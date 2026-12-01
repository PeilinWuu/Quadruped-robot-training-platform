import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Episode,Navigation,WAYPOINTS,replay,DT} from './episode-v1.mjs';
import {RulePolicy} from './policy-v1.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
function run(e,a){assert.equal(e.command(a).ok,true);while(e.pending&&!e.done)e.step();}
function extinguish(e){run(e,{type:'wait',duration:5});run(e,{type:'moveTo',viewpoint:'operate'});run(e,{type:'suppress',target:'tv',duration:5});}
test('actual apartment paths remain in inflated mesh free space',()=>{
 for(const name of ['inspect','operate','side']){const path=nav.path(WAYPOINTS.start,WAYPOINTS[name]);assert.ok(path,name);for(let i=1;i<path.length;i++)assert.ok(nav.segment(path[i-1],path[i]));}
 // Closed kitchen door / inflated passage separates this mesh component.
 assert.equal(nav.path(WAYPOINTS.start,WAYPOINTS.kitchen),null);
 assert.equal(nav.free([4.6,-3.1]),false);assert.equal(nav.path(WAYPOINTS.start,[4.6,-3.1]),null);
});
test('display frame partition cannot change simulation at equal time',()=>{
 const a=new Episode(nav),b=new Episode(nav);a.command({type:'moveTo',viewpoint:'operate'});b.command({type:'moveTo',viewpoint:'operate'});
 for(let i=0;i<600;i++)a.advance(1/60);for(let i=0;i<40;i++)b.advance(.25);
 assert.deepEqual(a.state(),b.state());assert.equal(a.tick,200);
});
test('invalid actions, busy, stale samples, and invalid time are rejected',()=>{
 const e=new Episode(nav);assert.equal(e.command({type:'moveTo',viewpoint:'bogus'}).ok,false);
 assert.equal(e.command({type:'wait',duration:NaN}).ok,false);assert.equal(e.command({type:'suppress',target:'bogus',duration:1}).ok,false);
 assert.equal(e.command({type:'report',conclusion:'safe'}).ok,false);e.command({type:'wait',duration:1});assert.equal(e.command({type:'wait',duration:1}).reason,'busy');
 assert.throws(()=>e.advance(-1));assert.throws(()=>e.recordObservation([{tick:8,simTime:.4,episodeId:e.id}]));
});
test('wrong location consumes resource and cannot suppress',()=>{
 const e=new Episode(nav);run(e,{type:'wait',duration:5});run(e,{type:'suppress',target:'tv',duration:5});
 assert.equal(e.lastResult.reason,'no-effect');assert.equal(e.extinguishedAt,null);assert.ok(e.resources<14);
});
test('effective action stops emission but retains decaying smoke/heat',()=>{
 const e=new Episode(nav);extinguish(e);const f=e.fields();assert.equal(f.flame,0);assert.ok(f.heat>.5&&f.smoke>.5);
 run(e,{type:'wait',duration:12});assert.ok(e.fields().heat<f.heat);assert.ok(e.fields().smoke>e.fields().heat);
});
test('stopping with hidden or unverified source cannot score success',()=>{
 const e=new Episode(nav);extinguish(e);run(e,{type:'wait',duration:20});e.command({type:'report',conclusion:'controlled'});assert.equal(e.outcome.success,false);
});
test('two visible thermal checks plus actual cool state are required',()=>{
 const e=new Episode(nav);extinguish(e);run(e,{type:'wait',duration:15});
 for(let i=0;i<2;i++){e.recordObservation([{episodeId:e.id,tick:e.tick,simTime:e.time,sensorId:'robot-thermal',valid:true,cues:{tv:{visible:true,hotFraction:0}}}]);if(i===0)run(e,{type:'wait',duration:3});}
 e.command({type:'report',conclusion:'controlled'});assert.equal(e.outcome.success,true);
 assert.deepEqual(replay(e.export(),nav).state(),e.state());
});
test('normal cooking is a no-response case; unnecessary response fails score',()=>{
 for(const act of [false,true]){const e=new Episode(nav,{scenario:'stove'});if(act)run(e,{type:'suppress',target:'stove',duration:1});for(let i=0;i<2;i++){run(e,{type:'wait',duration:3});e.recordObservation([{episodeId:e.id,tick:e.tick,simTime:e.time,sensorId:'fixed-rgb',valid:true,cues:{stove:{visible:true,blueChangeFraction:.01}}}]);}e.command({type:'report',conclusion:'normal'});assert.equal(e.outcome.success,!act);}
 const empty=new Episode(nav,{scenario:'stove'});empty.command({type:'report',conclusion:'normal'});assert.equal(empty.outcome.success,false);
});
test('action completion cannot overshoot into extra unobserved ticks at low FPS',()=>{
 const a=new Episode(nav),b=new Episode(nav);for(const action of [{type:'wait',duration:3},{type:'moveTo',viewpoint:'operate'},{type:'suppress',target:'tv',duration:5}]){
  a.command(action);b.command(action);while(a.pending)a.advance(1/60,{stopAtActionEnd:true});while(b.pending)b.advance(.413,{stopAtActionEnd:true});
 }assert.deepEqual(a.export(),b.export());
});
test('reignition, resource exhaustion and time budget remain causal',()=>{
 const e=new Episode(nav,{reignite:true});extinguish(e);run(e,{type:'wait',duration:8});assert.equal(e.extinguishedAt,null);assert.ok(e.fields().flame>0);
 const limited=new Episode(nav,{resource:.1});run(limited,{type:'suppress',target:'tv',duration:1});assert.equal(limited.resources,0);assert.equal(limited.command({type:'suppress',target:'tv',duration:1}).reason,'resource-exhausted');
 const timed=new Episode(nav,{duration:1});timed.advance(10);assert.equal(timed.outcome.conclusion,'timeout');assert.equal(timed.tick,Math.round(1/DT));
});
test('rule must not equate occluded thermal observation to success',()=>{
 const p=new RulePolicy();p.phase='verify';const action=p.decide({proprioception:{tick:500,simTime:25,resources:5},packets:[{sensorId:'robot-thermal',valid:true,cues:{tv:{visible:false,hotFraction:0}}}]});
 assert.deepEqual(action,{type:'report',conclusion:'unresolved'});
});
test('physical replay reproduces failed then effective response',()=>{
 const e=new Episode(nav,{},23);run(e,{type:'wait',duration:5});run(e,{type:'suppress',target:'tv',duration:2});extinguish(e);run(e,{type:'wait',duration:3});e.command({type:'stop'});
 assert.deepEqual(replay(e.export(),nav).state(),e.state());assert.ok(!('fields' in e.proprioception()));assert.ok(!('scenario' in e.proprioception()));
});
test('late observations cannot retroactively validate a reported result on replay',()=>{
 const e=new Episode(nav);extinguish(e);run(e,{type:'wait',duration:15});
 e.recordObservation([{episodeId:e.id,tick:e.tick,simTime:e.time,sensorId:'robot-thermal',valid:true,cues:{tv:{visible:true,hotFraction:0}}}]);
 run(e,{type:'wait',duration:3});e.command({type:'report',conclusion:'controlled'});
 e.recordObservation([{episodeId:e.id,tick:e.tick,simTime:e.time,sensorId:'robot-thermal',valid:true,cues:{tv:{visible:true,hotFraction:0}}}]);
 assert.equal(e.outcome.success,false);assert.deepEqual(replay(e.export(),nav).state(),e.state());
});

