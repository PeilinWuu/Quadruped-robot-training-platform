import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Navigation,WAYPOINTS} from './episode-v2.mjs';
import {generateCandidates,workEligibility,segmentBox,SCREEN} from './candidate-planner.mjs';
import {CandidateEpisode,replayCandidates} from './candidate-episode.mjs';
import {candidateInput,validateAction,rebindCandidateAction} from './candidate-protocol.mjs';
import {CandidateGateway,parseCandidateAction} from './candidate-gateway.mjs';
import {executeSurvey} from './survey-executor.mjs';
import {DEVELOPMENT} from './suite.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
const geometry=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_app_demo/candidate-geometry.json',import.meta.url)));
const make=(config={})=>new CandidateEpisode(nav,geometry,config,17,'test');
function act(e,a){const result=e.command(a);while(e.pending&&!e.done)e.step();return result;}
function imageInput(e){
 const base=new URL('../../outputs/fire_episode_v2/',import.meta.url),row=JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').split('\n')[0]);
 const assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
 const packets=row.input.packets.map(p=>({...p,tick:e.tick,simTime:e.time,image:p.valid?'data:image/png;base64,'+fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64'):null}));
 return candidateInput(e.proprioception(),packets,[],e.candidates());
}
test('all development cases produce reachable, diverse geometric candidates without hidden labels',()=>{
 for(const row of DEVELOPMENT){const e=make(row.config),catalog=e.candidates();
  assert.ok(catalog.candidates.length>0,row.id);assert.ok(catalog.candidates.some(c=>c.target===e.target&&c.role==='work'),row.id+' work');
  for(const c of catalog.candidates){const route=nav.path(e.robot,c.position);assert.ok(route);assert.ok(route.slice(1).every((p,i)=>nav.segment(route[i],p)));assert.ok(c.geometricVisibility>=.222);
   if(c.role==='work')assert.equal(workEligibility(nav,geometry,c.position,c.target,e.screenPresent).ok,true);
  }
  assert.ok(!JSON.stringify(catalog).includes('effectiveness'));assert.ok(!JSON.stringify(catalog).includes('abnormal'));
 }
 const a=make({scenario:'tv',effectiveness:0}),b=make({scenario:'tv-benign',effectiveness:1,reignite:true});assert.deepEqual(a.candidates(),b.candidates());
});
test('map obstruction and robot position alter selection; wall-disconnected targets are not offered',()=>{
 const open=make().candidates(),blocked=make({occlusionUntil:10}).candidates();
 assert.notDeepEqual(open.candidates.map(c=>[c.position,c.geometricVisibility]),blocked.candidates.map(c=>[c.position,c.geometricVisibility]));
 assert.equal(open.candidates.some(c=>c.target==='stove'&&c.role==='work'),false);
 assert.equal(make({scenario:'stove'}).candidates().candidates.some(c=>c.target==='tv'),false);
 const shifted=generateCandidates(nav,geometry,{robot:WAYPOINTS.side,tick:0});assert.notDeepEqual(open.candidates,shifted.candidates);
 assert.equal(segmentBox([6,1,-4],[4,1,-4],SCREEN),true);assert.equal(segmentBox([6,.5,-3],[4,1,-3],SCREEN),false);
});
test('stale IDs, arbitrary coordinates and old point names cannot execute',()=>{
 const e=make(),c=e.candidates().candidates[0];assert.equal(validateAction({type:'moveTo',viewpoint:c.id},e.candidates()),null);
 act(e,{type:'wait',duration:3});assert.equal(e.command({type:'moveTo',viewpoint:c.id}).reason,'stale-or-unknown-candidate');
 for(const a of [{type:'moveTo',viewpoint:'operate'},{type:'moveTo',viewpoint:c.id,position:[1,2]}])assert.equal(e.command(a).ok,false);
 assert.equal(e.pending,null);
});
test('multiple generated work positions suppress, including outside legacy zone, and replay exactly',()=>{
 const initial=make(),choices=initial.candidates().candidates.filter(c=>c.role==='work');
 assert.ok(choices.some(c=>Math.hypot(c.position[0]-WAYPOINTS.operate[0],c.position[1]-WAYPOINTS.operate[1])>.22));
 assert.ok(choices.length>=2);
 for(const choice of choices){const e=make();assert.equal(act(e,{type:'moveTo',viewpoint:choice.id}).ok,true);assert.equal(e.cameraTarget,'tv');
  act(e,{type:'wait',duration:6});assert.equal(act(e,{type:'suppress',target:'tv',duration:5}).ok,true);assert.notEqual(e.extinguishedAt,null);
  const log=e.export(),r=replayCandidates(log,nav,geometry);assert.deepEqual(r.state(),e.state());assert.deepEqual(r.events,e.events);
 }
});
test('ineligible treatment fails without resource consumption; wait remains in place',()=>{
 const e=make(),before=e.resources,position=[...e.robot];assert.equal(act(e,{type:'suppress',target:'tv',duration:5}).ok,false);assert.equal(e.resources,before);
 act(e,{type:'wait',duration:3});assert.deepEqual(e.robot,position);
 const log=e.export();log.candidateGeometry={...geometry,cameraHeight:10};assert.throws(()=>replayCandidates(log,nav,geometry),/geometry mismatch/);
});
test('display timestep partitions, timeout and thermal integration retain deterministic replay',()=>{
 const a=make({duration:4}),b=make({duration:4});
 for(const e of [a,b])e.command({type:'wait',duration:10});
 a.advance(4);for(let i=0;i<40;i++)b.advance(.1);
 assert.deepEqual(a.state(),b.state());assert.equal(a.outcome.conclusion,'timeout');assert.ok(a.surfaceHeat.tv>0);
 assert.deepEqual(replayCandidates(a.export(),nav,geometry).state(),a.state());
 const c=make(),chosen=c.candidates().candidates[0];act(c,{type:'moveTo',viewpoint:chosen.id});
 const tampered=c.export();tampered.events.find(v=>v.type==='candidate-selected').candidate.position=[0,0];assert.throws(()=>replayCandidates(tampered,nav,geometry),/selection replay mismatch/);
});
test('an isolated free component yields an explicit empty candidate list',()=>{
 const robot=nav.point(nav.index(WAYPOINTS.start)+1),isolated=new Navigation({...nav.data,blocked:nav.data.blocked.map(()=>1)});isolated.data.blocked[isolated.index(robot)]=0;
 const result=generateCandidates(isolated,geometry,{robot,tick:0});assert.deepEqual(result.candidates,[]);assert.ok(result.targets.every(t=>t.workCandidates===0&&t.observationCandidates===0));
});
test('late candidate proposals rebind only to the same target and role in the current geometry',()=>{
 const source={candidates:[{id:'old-tv-view',target:'tv',role:'observe'}]},current={candidates:[
  {id:'far-tv-view',target:'tv',role:'observe',pathLength:3,geometricVisibility:1},
  {id:'near-tv-view',target:'tv',role:'observe',pathLength:1,geometricVisibility:.5},
  {id:'tv-work',target:'tv',role:'work',pathLength:.2,geometricVisibility:1},
 ]};
 assert.deepEqual(rebindCandidateAction({type:'moveTo',viewpoint:'old-tv-view'},source,current),{action:{type:'moveTo',viewpoint:'near-tv-view'},rebound:true,from:'old-tv-view',to:'near-tv-view'});
 assert.equal(rebindCandidateAction({type:'moveTo',viewpoint:'missing'},source,current),null);
});
test('candidate gateway recomputes geometry, preserves only three sensors and validates current output IDs',async()=>{
 const e=make(),input=imageInput(e),config={baseUrl:'https://example.invalid',model:'test',reasoningEffort:'low',maxCompletionTokens:1024,timeoutMs:1000,maxCallsPerServerSession:2,maxCallsPerEpisode:2};
 let sent;const chosen=e.candidates().candidates[0],gateway=new CandidateGateway({nav,geometry,config,apiKey:'test-secret',traceDirectory:fs.mkdtempSync(path.join(os.tmpdir(),'candidate-test-')),
  fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'moveTo',viewpoint:chosen.id})}}]}));}});
 input.secret='hidden';const preview=gateway.inspect(input);assert.equal(gateway.calls,0);assert.equal(preview.attachments.length,3);assert.ok(!preview.metadataText.includes('hidden'));
 const reply=await gateway.decide(input);assert.equal(reply.ok,true);assert.equal(reply.inspection.requestSha256,preview.requestSha256);assert.equal(sent.messages[1].content.filter(c=>c.type==='image_url').length,3);
 const tampered=structuredClone(input);tampered.map.candidates.candidates[0].position=[0,0];assert.throws(()=>gateway.inspect(tampered),/snapshot mismatch/);
 const extra=structuredClone(input);extra.packets.push({...input.packets[0],sensorId:'spectator'});assert.throws(()=>gateway.inspect(extra),/three/);
 assert.throws(()=>parseCandidateAction({choices:[{finish_reason:'stop',message:{content:'{"type":"moveTo","viewpoint":"operate"}'}}]},e.candidates()),/candidate/);
 input.history=[{tick:0,action:{type:'moveTo',viewpoint:chosen.id},result:{ok:true,reason:'arrived',action:'moveTo'}}];assert.equal(gateway.cleanInput(input).history[0].action.viewpoint,chosen.id);
});
test('survey plans are bounded and their timestamped views remain historical request evidence',async()=>{
 const e=make(),old=imageInput(e);act(e,{type:'wait',duration:3});const input=imageInput(e);input.recentViews=[{tick:old.packets[0].tick,packets:old.packets}];
 input.history=[{tick:old.packets[0].tick,action:{type:'survey',targets:['tv','stove']},result:{ok:true,reason:'survey-complete',action:'survey'}}];
 assert.equal(validateAction({type:'survey',targets:['tv','stove']}),null);
 for(const action of [{type:'survey',targets:[]},{type:'survey',targets:['tv','tv']},{type:'survey',targets:['tv','stove','tv']},{type:'survey',targets:['wall']}])assert.match(validateAction(action),/survey/);
 let sent;const config={baseUrl:'https://example.invalid',model:'test',reasoningEffort:'low',maxCompletionTokens:1024,timeoutMs:1000,maxCallsPerServerSession:2,maxCallsPerEpisode:2};
 const gateway=new CandidateGateway({nav,geometry,config,apiKey:'test-secret',traceDirectory:fs.mkdtempSync(path.join(os.tmpdir(),'candidate-test-')),
  fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'survey',targets:['tv','stove']})}}]}));}});
 const reply=await gateway.decide(input);assert.equal(reply.ok,true);assert.deepEqual(reply.action,{type:'survey',targets:['tv','stove']});
 assert.equal(sent.messages[1].content.filter(c=>c.type==='image_url').length,6);assert.equal(reply.inspection.attachments.filter(a=>a.group==='history-0').length,3);
 const stale=structuredClone(input);stale.recentViews[0].tick=input.proprioception.tick;stale.recentViews[0].packets.forEach(p=>{p.tick=input.proprioception.tick;p.simTime=input.proprioception.simTime;});assert.throws(()=>gateway.inspect(stale),/recent view time/);
 const malformed=structuredClone(input);malformed.recentViews[0].packets[1].sensorId='spectator';assert.throws(()=>gateway.inspect(malformed),/sensor order/);
});
test('local survey executor replans every target, captures each arrival, and stops on failed navigation',async()=>{
 const e=make(),candidateRevisions=[],observed=[];
 const result=await executeSurvey({targets:['tv','stove'],getCandidates:()=>{const c=e.candidates();candidateRevisions.push(c.revision);return c.candidates;},
  move:action=>Promise.resolve(act(e,action)),observe:async()=>{const tick=e.tick;observed.push(tick);return ['fixed-rgb','robot-rgb','robot-thermal'].map(sensorId=>({sensorId,tick,simTime:tick*.05,valid:false,image:null}));}});
 assert.equal(result.ok,true);assert.equal(result.steps.length,2);assert.equal(result.views.length,2);assert.deepEqual(result.views.map(v=>v.tick),observed);
 assert.equal(new Set(candidateRevisions).size,2);assert.ok(candidateRevisions[0]!==candidateRevisions[1]);
 let moves=0;const stopped=await executeSurvey({targets:['tv','stove'],getCandidates:()=>e.candidates().candidates,
  move:async()=>{moves++;return {ok:false,reason:'blocked'};},observe:async()=>{throw Error('must not observe after failed move');}});
 assert.equal(stopped.ok,false);assert.equal(stopped.reason,'blocked');assert.equal(stopped.views.length,0);assert.equal(moves,1);
 const unreachable=await executeSurvey({targets:['tv'],getCandidates:()=>[],move:async()=>({ok:true}),observe:async()=>[]});assert.equal(unreachable.reason,'no-observation-candidate:tv');
});
