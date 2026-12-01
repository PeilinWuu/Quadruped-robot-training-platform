import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {TaskLedger} from './task-ledger.mjs';
import {ObservationMemory} from './observation-memory.mjs';
import {buildContext, buildContextRequest} from './protocol-v3.mjs';

const base = new URL('../../outputs/fire_episode_v2/',import.meta.url);
const row = JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').trim().split('\n')[0]);
const assets = JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
const fixture = structuredClone(row.input);
for (const p of fixture.packets) if (p.valid) p.image = 'data:image/png;base64,' +
  fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64');
const mapVersion = 'a'.repeat(64);
function capture(tick, {missing = false, moved = false} = {}) {
  const input = structuredClone(fixture);
  Object.assign(input.proprioception,{tick,simTime:tick*.05,lastAction:null});
  for (const p of input.packets) {
    Object.assign(p,{tick,simTime:tick*.05,episodeId:'test-run'});
    if (moved) p.pose.position[0] += 1;
    if (missing && p.sensorId === 'robot-thermal') Object.assign(p,{valid:false,image:null});
  }
  return {episodeId:'test-run',...input};
}
function fact(index,startedTick,endedTick,action,result = {ok:true,reason:'skill-executed',used:5}) {
  return {index,startedTick,endedTick,action:structuredClone(action),result:{...result,action:action.type},
    from:[0,0],to:[0,0],mapVersion};
}
const suppress = {type:'suppress',target:'tv',duration:5};

test('ledger keeps execution facts and pending verification, never infers effect from report',()=>{
  const ledger = new TaskLedger();
  ledger.append({...fact(0,0,100,suppress),truthControlled:true,seed:19,config:{hidden:true}});
  ledger.append(fact(1,100,100,{type:'report',conclusion:'controlled'},{ok:true,reason:'report-recorded'}));
  const summary = ledger.summarize(100,{robot:[0,0],mapVersion});
  assert.equal(summary.targets[0].resourceUsed,5);
  assert.equal(summary.targets[0].verificationPending,true);
  assert.equal(summary.lastReportedConclusion,'controlled');
  for (const key of ['truthControlled','seed','config']) assert.ok(!JSON.stringify(summary).includes(key));
  assert.equal(ledger.eventsAt(99).length,0);
});

test('ledger rejects out-of-order, overlapping, impossible resource and arbitrary receipt text',()=>{
  for (const mutate of [e=>e.index=1,e=>e.endedTick=-1,e=>e.result.used=99,
    e=>e.result.reason='source-suppressed',e=>e.action.truth=true]) {
    const e = fact(0,0,100,suppress); mutate(e); assert.throws(()=>new TaskLedger().append(e));
  }
  const ledger = new TaskLedger(); ledger.append(fact(0,0,100,suppress));
  assert.throws(()=>ledger.append(fact(1,99,200,suppress)),/overlapping/);
});

test('failed viewpoint is contextual and remains reconsiderable after motion/map changes',()=>{
  const ledger = new TaskLedger();
  ledger.append(fact(0,0,0,{type:'moveTo',viewpoint:'kitchen'},{ok:false,reason:'unreachable'}));
  assert.equal(ledger.summarize(0,{robot:[0,0],mapVersion}).failedMoves[0].sameStartAndMap,true);
  assert.equal(ledger.summarize(0,{robot:[1,0],mapVersion}).failedMoves[0].sameStartAndMap,false);
  assert.equal(ledger.summarize(0,{robot:[0,0],mapVersion:'b'.repeat(64)}).failedMoves[0].sameStartAndMap,false);
});

test('registry excludes cues/labels, computes hashes and protects references across queries',()=>{
  const memory = new ObservationMemory('test-run'), input = capture(0);
  input.packets[0].cues={truth:1}; input.packets[0].pose.hidden='secret';
  const g = memory.register(input), ref = g.packets[0];
  assert.deepEqual(g,new ObservationMemory('test-run').register(input),'rebuilding the same capture must keep stable references');
  assert.match(ref.sha256,/^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(g).includes('secret')); assert.ok(!JSON.stringify(g).includes('cues'));
  ref.pose.position[0] = 999;
  assert.notEqual(memory.resolve({episodeId:'test-run',observationId:ref.observationId,atTick:0}).pose.position[0],999);
  assert.throws(()=>memory.resolve({episodeId:'other',observationId:ref.observationId,atTick:0}),/cross-episode/);
  assert.throws(()=>memory.resolve({episodeId:'test-run',observationId:'../../secret.png',atTick:0}),/unknown/);
  assert.throws(()=>memory.register({...capture(20),episodeId:'other'}),/cross-episode/);
  const future = memory.register(capture(20));
  assert.throws(()=>memory.resolve({episodeId:'test-run',observationId:future.packets[0].observationId,atTick:19}),/future/);
});

test('history selects pre/post action by public times, not truth or cue values',()=>{
  const memory = new ObservationMemory('test-run'), ledger = new TaskLedger();
  const groups = [0,20,120,180,200].map(t=>memory.register(capture(t)));
  ledger.append(fact(0,20,120,suppress));
  const selected = memory.select({episodeId:'test-run',currentGroupId:groups.at(-1).groupId,
    decisionTick:200,executions:ledger.eventsAt(200)});
  assert.deepEqual(selected.historical.map(g=>g.captureTick),[20,120]);
  assert.equal(selected.imageCount,9);
  const none = memory.select({episodeId:'test-run',currentGroupId:groups.at(-1).groupId,decisionTick:200,
    executions:ledger.eventsAt(200),maxHistoricalGroups:0});
  assert.equal(none.imageCount,3); assert.deepEqual(none.historical,[]);
});

test('repeat captures/retrieval at one timestamp never become two historical samples',()=>{
  const memory = new ObservationMemory('test-run');
  const first = memory.register(capture(0)), duplicate = memory.register(capture(0));
  assert.equal(first.groupId,duplicate.groupId);
  const changed = capture(0,{moved:true}), current = memory.register(changed);
  const chosen = memory.select({episodeId:'test-run',currentGroupId:current.groupId,decisionTick:0});
  assert.deepEqual(chosen.historical,[]);
  assert.throws(()=>memory.select({episodeId:'test-run',currentGroupId:first.groupId,decisionTick:0}),/latest/);
});

test('current dropout stays missing despite valid thermal history; moved camera retains its pose',()=>{
  const memory = new ObservationMemory('test-run'); memory.register(capture(0));
  const current = memory.register(capture(100,{missing:true,moved:true}));
  const selected = memory.select({episodeId:'test-run',currentGroupId:current.groupId,decisionTick:140});
  assert.equal(selected.current.packets[2].valid,false); assert.equal(selected.current.packets[2].sha256,null);
  assert.equal(selected.current.packets[2].ageSeconds,2); assert.equal(selected.historical[0].packets[2].valid,true);
  assert.notDeepEqual(selected.current.packets[1].pose,selected.historical[0].packets[1].pose);
  assert.equal(selected.imageCount,5);
});

test('unregistered, remote, malformed, future and over-capacity captures fail before indexing',()=>{
  for (const mutate of [v=>v.packets[0].image='https://example.invalid/image.png',
    v=>v.packets[0].tick=99,v=>v.packets[0].pose.target=[NaN,0,0],v=>v.packets[0].episodeId='other']) {
    const v=capture(0);mutate(v);assert.throws(()=>new ObservationMemory('test-run').register(v));
  }
  const memory=new ObservationMemory('test-run',{maxGroups:1});memory.register(capture(0));
  assert.throws(()=>memory.register(capture(1)),/capacity/);
});

test('context builder uses registry images and ledger receipts, ignoring injected input objects',()=>{
  const memory = new ObservationMemory('test-run'), ledger = new TaskLedger();
  memory.register(capture(0));const v=capture(100), current=memory.register(v);
  v.proprioception.config='secret';v.proprioception.lastAction={ok:true,reason:'secret',action:'wait'};
  const options={episodeId:'test-run',memory,ledger,currentGroupId:current.groupId,
    proprioception:v.proprioception,mapVersion,config:{model:'offline',reasoningEffort:'low',maxCompletionTokens:1024},
    prompt:'test',context:{groundTruth:'secret'}};
  const context=buildContext(options),built=buildContextRequest(options);
  assert.equal(context.proprioception.lastAction,null);
  assert.ok(!JSON.stringify(built.request).includes('secret'));
  assert.equal(built.attachments.length,6);
  assert.equal(built.request.messages[1].content.filter(p=>p.type==='image_url').length,6);
  assert.match(built.requestSha256,/^[a-f0-9]{64}$/);
  assert.ok(built.request.messages[1].content.some(p=>p.text?.includes('historical')));
});
