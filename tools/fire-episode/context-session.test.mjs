import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ContextSession} from './context-session.mjs';
import {compareReplayState} from './thermal-lab-server.mjs';
const base=new URL('../../outputs/fire_episode_v2/',import.meta.url);
const input=JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').trim().split('\n')[0]).input;
const assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
for(const p of input.packets)if(p.valid)p.image='data:image/png;base64,'+fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64');
const map='a'.repeat(64),id='session-test';
test('cross-runtime replay permits roundoff only, preserving structure and discrete values',()=>{
  assert.ok(compareReplayState({tick:1,heat:.1+.2},{tick:1,heat:.3}).maxAbsoluteDifference<1e-10);
  assert.throws(()=>compareReplayState({tick:1},{tick:2}),/mismatch/);
  assert.throws(()=>compareReplayState({heat:.1},{heat:.10001}),/mismatch/);
  assert.throws(()=>compareReplayState({heat:.1},{heat:.1,hidden:1}),/shape/);
  assert.throws(()=>compareReplayState({heat:NaN},{heat:NaN}),/mismatch/);
});
const wait={type:'wait',duration:3};
const suppression={type:'suppress',target:'tv',duration:5};
const receipt=action=>({ok:true,reason:action.type==='wait'?'wait-complete':'skill-executed',action:action.type,...(action.type==='suppress'?{used:5}:{})});
function capture(tick,resources=18,lastAction=null){
  const c=structuredClone(input);c.episodeId=id;
  Object.assign(c.proprioception,{tick,simTime:tick*.05,resources,lastAction,robot:[1,1],busy:false,done:false});
  for(const p of c.packets)Object.assign(p,{tick,simTime:tick*.05,episodeId:id});
  return c;
}
function fact(index,start,end,action=wait){return {index,startedTick:start,endedTick:end,action,result:receipt(action),from:[1,1],to:[1,1],mapVersion:map};}
test('streaming preview selects only registered past images and completed receipts',()=>{
  const s=new ContextSession(id,map);s.capture(capture(0));
  s.executed(fact(0,0,60));s.capture(capture(60,18,receipt(wait)));
  s.executed(fact(1,60,160,suppression));s.capture(capture(160,13,receipt(suppression)));
  s.executed(fact(2,160,220));const c=s.capture(capture(220,13,receipt(wait)));
  assert.deepEqual(c.observations.historical.map(g=>g.captureTick),[60,160]);
  assert.equal(c.taskLedger.targets[0].resourceUsed,5);
  assert.equal(c.observations.imageCount,9);
  assert.equal(s.preview(0).observations.imageCount,3);
  const preview=s.inspect({model:'test',reasoningEffort:'low',maxCompletionTokens:100},'test prompt');
  assert.equal(preview.providerCalls,0);assert.equal(preview.attachments.length,9);
  assert.ok(!JSON.stringify(preview).includes('data:image'));
});
test('session rejects cross episode, skipped receipts and forged resource/pose',()=>{
  const s=new ContextSession(id,map);s.capture(capture(0));
  assert.throws(()=>s.capture({...capture(0),episodeId:'other'}),/cross-session/);
  assert.throws(()=>s.capture(capture(60)),/receipt/);
  assert.throws(()=>s.executed(fact(0,1,60)),/contiguous/);
  assert.throws(()=>s.executed({...fact(0,0,60),to:[2,2]}),/position/);
  s.executed(fact(0,0,60));assert.throws(()=>s.capture(capture(60,17,receipt(wait))),/state differs/);
  const p=capture(60,18,receipt(wait));p.proprioception.robot=[2,2];assert.throws(()=>s.capture(p),/state differs/);
  assert.throws(()=>s.preview(),/capture required/);
  s.capture(capture(60,18,receipt(wait)));assert.equal(s.audit().executions.length,1);
});
test('hidden client labels and arbitrary fields never enter constructed context',()=>{
  const s=new ContextSession(id,map),p=capture(0);
  p.config={effectiveness:0};p.proprioception.truthControlled=true;
  p.packets.forEach(o=>{o.cues={hidden:true};o.scenario='secret';});
  const result=JSON.stringify(s.capture(p));
  for(const token of ['truthControlled','effectiveness','secret','cues'])assert.ok(!result.includes(token));
});
test('missing current sensor is preserved despite valid historical sensor',()=>{
  const s=new ContextSession(id,map);s.capture(capture(0));s.executed(fact(0,0,60));
  const p=capture(60,18,receipt(wait));Object.assign(p.packets[2],{valid:false,image:null});
  const c=s.capture(p);assert.equal(c.observations.current.packets[2].valid,false);
  assert.equal(c.observations.historical[0].packets[2].valid,true);assert.equal(c.observations.imageCount,5);
});
test('duplicate capture does not create a second observation time; returned audit is immutable',()=>{
  const s=new ContextSession(id,map);s.capture(capture(0));s.capture(capture(0));
  assert.equal(s.audit().captures.length,1);assert.equal(s.preview().observations.historical.length,0);
  const audit=s.audit();audit.captures.length=0;assert.equal(s.audit().captures.length,1);
});
