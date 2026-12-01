import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Episode,Navigation,replay} from './episode-v2.mjs';
import {policyInput,validateAction,MAP} from './protocol.mjs';
import {CASES,DEVELOPMENT,manifest} from './suite.mjs';
import {RulePolicy} from './policy-v2.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
const run=(e,a)=>{assert.ok(e.command(a).ok);while(e.pending&&!e.done)e.step();};
function packet(e,values={}){return {episodeId:e.id,tick:e.tick,simTime:e.time,sensorId:'robot-thermal',valid:true,cues:{tv:{visible:true,hotFraction:0,meanHeat:0}},...values};}
test('public contract removes labels, seed, run names, scoring, arbitrary packet keys',()=>{
 const e=new Episode(nav,{},19,'D01-tv-anomaly');
 const input=policyInput({...e.proprioception(),config:e.config,seed:19,episodeId:e.id,truth:{flame:1}},[{...packet(e),scenario:'tv',path:'secret/D01',groundTruth:true}],[],{includeCues:false});
 const s=JSON.stringify(input);for(const forbidden of ['D01','seed','groundTruth','scenario','secret','hotFraction'])assert.ok(!s.includes(forbidden),forbidden);
 assert.equal(input.protocol,'fire-policy-v2');assert.equal(input.map.targets.length,2);
});
test('missing sensors never retain an earlier image or cue',()=>{
 const e=new Episode(nav);const out=policyInput(e.proprioception(),[packet(e,{valid:false,image:'old.png'})],[],{includeCues:true});assert.equal(out.packets[0].image,null);assert.deepEqual(out.packets[0].cues,{});
});
test('malformed or privileged action fields cannot mutate state',()=>{
 const e=new Episode(nav);for(const a of [null,[],{type:'toString'},{type:'__proto__'},{type:'suppress',target:'tv',duration:5,effectiveness:10},{type:'wait',duration:Infinity},{type:'moveTo',viewpoint:'arbitrary'},{type:'report',conclusion:'safe'}]){assert.ok(validateAction(a));assert.equal(e.command(a).ok,false);}assert.equal(e.time,0);assert.equal(e.resources,18);
});
test('same stove produces indistinguishable early state, then diverges',()=>{
 const normal=new Episode(nav,{scenario:'stove'}),bad=new Episode(nav,{scenario:'stove-abnormal',onset:6});normal.elapse(5);bad.elapse(5);assert.deepEqual(normal.fields(),bad.fields());normal.elapse(4);bad.elapse(4);assert.equal(normal.fields().stoveFlame,0);assert.ok(bad.fields().stoveFlame>0);
});
test('stove abstract suppression acts on stove source while residual heat stays',()=>{
 const e=new Episode(nav,{scenario:'stove-abnormal'});run(e,{type:'wait',duration:9});run(e,{type:'suppress',target:'stove',duration:5});assert.ok(e.extinguishedAt);assert.equal(e.fields().stoveFlame,0);assert.ok(e.fields().stoveHeat>.5);assert.equal(e.fields().burner,0);
});
test('skill receipt does not reveal efficacy; image feedback must establish it',()=>{
 const a=new Episode(nav,{effectiveness:0}),b=new Episode(nav,{effectiveness:1});for(const e of [a,b]){run(e,{type:'wait',duration:5});run(e,{type:'moveTo',viewpoint:'operate'});run(e,{type:'suppress',target:'tv',duration:5});}assert.deepEqual(a.lastResult,b.lastResult);assert.equal(a.extinguishedAt,null);assert.notEqual(b.extinguishedAt,null);
});
test('decision delay advances latent state without retimestamping observations',()=>{
 const e=new Episode(nav,{reignite:true,reigniteDelay:1});run(e,{type:'wait',duration:5});run(e,{type:'moveTo',viewpoint:'operate'});run(e,{type:'suppress',target:'tv',duration:4.3});e.recordObservation([packet(e)]);const before=e.observations[0].tick;e.elapse(2);
 assert.equal(e.observations[0].tick,before);assert.equal(e.tick,before+40);assert.ok(e.reignited);assert.deepEqual(replay(e.export(),nav).state(),e.state());
});
test('freshness and negative evidence are required for clearance',()=>{
 const e=new Episode(nav);run(e,{type:'wait',duration:5});run(e,{type:'moveTo',viewpoint:'operate'});run(e,{type:'suppress',target:'tv',duration:5});run(e,{type:'wait',duration:18});e.recordObservation([packet(e)]);run(e,{type:'wait',duration:3});e.recordObservation([packet(e)]);e.elapse(4);e.command({type:'report',conclusion:'controlled'});assert.equal(e.outcome.success,false);assert.ok(e.outcome.falseClearance);
});
test('normal report cannot precede common observation window; future anomaly fails truth score',()=>{
 for(const scenario of ['stove','stove-abnormal']){const e=new Episode(nav,{scenario});for(let i=0;i<2;i++){run(e,{type:'wait',duration:3});e.recordObservation([packet(e,{sensorId:'fixed-rgb',cues:{stove:{visible:true,blueChangeFraction:.01,warmChangeFraction:0}}})]);}e.command({type:'report',conclusion:'normal'});assert.equal(e.outcome.success,false);}
});
test('current missing or occluded thermal packet invalidates earlier cold clearance',()=>{
 for(const replacement of [{valid:false,image:null,cues:{}},{valid:true,cues:{tv:{visible:false,hotFraction:0}}}]){
  const e=new Episode(nav);run(e,{type:'wait',duration:5});run(e,{type:'moveTo',viewpoint:'operate'});run(e,{type:'suppress',target:'tv',duration:5});run(e,{type:'wait',duration:18});
  e.recordObservation([packet(e)]);run(e,{type:'wait',duration:3});e.recordObservation([packet(e)]);run(e,{type:'wait',duration:1});e.recordObservation([packet(e,replacement)]);
  e.command({type:'report',conclusion:'controlled'});assert.equal(e.outcome.truthControlled,true);assert.equal(e.outcome.verified,false);assert.equal(e.outcome.success,false);
 }
});
test('model image metadata cannot carry extra labels or scoring',()=>{
 const e=new Episode(nav);const out=policyInput(e.proprioception(),[packet(e,{image:{file:'asset:abc',sha256:'abc',bytes:10,scenario:'tv',truth:{heat:1}}})]);
 assert.deepEqual(out.packets[0].image,{file:'asset:abc',sha256:'abc',bytes:10});assert.equal(out.packets[0].cues,undefined);
});
test('reserved split is locked, disjoint, and not present in development batch',()=>{
 const frozen=JSON.parse(fs.readFileSync(new URL('./suite-manifest.json',import.meta.url)));assert.deepEqual(frozen,manifest());assert.equal(CASES.length,18);assert.equal(DEVELOPMENT.length,12);
 assert.equal(new Set(CASES.map(c=>c.id)).size,18);assert.equal(new Set(CASES.map(c=>JSON.stringify(c.config))).size,18);assert.ok(DEVELOPMENT.every(c=>c.split==='development'));
});
test('weak suppression is retried from observed heat stall; absent heat is unknown',()=>{
 const policy=new RulePolicy();policy.target='tv';policy.phase='verify';policy.lastHeat=1;policy.lastApplied=5;
 const e=new Episode(nav);e.elapse(14);const action=policy.decide(policyInput(e.proprioception(),[packet(e,{cues:{tv:{visible:true,hotFraction:1,meanHeat:1}}})],[],{includeCues:true}));assert.equal(action.type,'suppress');
 const unknown=new RulePolicy();unknown.phase='verify';unknown.target='tv';assert.equal(unknown.decide({proprioception:{tick:300,simTime:15,resources:10},map:MAP,packets:[]}).type,'wait');
});
test('operator cancellation of a local motion task replays with an explicit cancellation receipt',()=>{
 const e=new Episode(nav,{},31);e.command({type:'moveTo',viewpoint:'operate'});for(let i=0;i<20;i++)e.step();assert.equal(e.cancelPending('operator-stop'),true);
 assert.equal(e.lastResult.reason,'operator-stop');const restored=replay(e.export(),nav);assert.deepEqual(restored.state(),e.state());
 assert.equal(restored.events.filter(v=>v.type==='task-cancelled').length,1);
});
test('v2 replay remains invariant across render frame partitions',()=>{
 const a=new Episode(nav),b=new Episode(nav);for(const cmd of [{type:'wait',duration:5},{type:'moveTo',viewpoint:'operate'},{type:'suppress',target:'tv',duration:5}]){a.command(cmd);b.command(cmd);while(a.pending)a.advance(1/60,{stopAtActionEnd:true});while(b.pending)b.advance(.37,{stopAtActionEnd:true});}a.elapse(2);b.elapse(2);assert.deepEqual(a.export(),b.export());assert.deepEqual(replay(a.export(),nav).state(),a.state());
});
