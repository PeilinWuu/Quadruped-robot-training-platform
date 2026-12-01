import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Episode as EpisodeV2} from './episode-v2.mjs';
import {ThermalEpisode,Navigation,replayThermal,DT} from './episode-v3-thermal.mjs';
import {policyInput} from './protocol.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
const run=(e,action)=>{assert.equal(e.command(action).ok,true);while(e.pending&&!e.done)e.step();};
const prepare=e=>{run(e,{type:'wait',duration:6});run(e,{type:'moveTo',viewpoint:'operate'});};

test('prototype heat stays bounded and continuous across source shutoff and reignition',()=>{
  const e=new ThermalEpisode(nav,{reignite:true},17);
  prepare(e);let previous=e.fields().heat,maxChange=0;
  e.command({type:'suppress',target:'tv',duration:5});
  for(let i=0;i<600;i++){
    e.step();const heat=e.fields().heat;assert.ok(heat>=0&&heat<=1);
    maxChange=Math.max(maxChange,Math.abs(heat-previous));previous=heat;
  }
  assert.ok(e.reignited);assert.ok(maxChange<=1-Math.exp(-DT/4)+1e-12);
  const log=e.export();assert.deepEqual(replayThermal(log,nav).state(),e.state());
});

test('partial suppression changes subsequent heat even before source shutoff',()=>{
  const a=new ThermalEpisode(nav,{},17),b=new ThermalEpisode(nav,{},17);
  prepare(a);prepare(b);run(a,{type:'suppress',target:'tv',duration:2});run(b,{type:'wait',duration:2});
  assert.equal(a.extinguishedAt,null);assert.ok(a.fields().heat<b.fields().heat);
  assert.equal(a.lastResult.reason,'skill-executed');
});

test('actual source efficacy remains hidden behind identical receipts',()=>{
  const a=new ThermalEpisode(nav,{effectiveness:0},17),b=new ThermalEpisode(nav,{effectiveness:1},17);
  prepare(a);prepare(b);run(a,{type:'suppress',target:'tv',duration:5});run(b,{type:'suppress',target:'tv',duration:5});
  assert.deepEqual(a.lastResult,b.lastResult);assert.equal(a.extinguishedAt,null);assert.notEqual(b.extinguishedAt,null);
  assert.ok(a.fields().heat>b.fields().heat);assert.ok(b.fields().heat>0);
});

test('thermal prototype is invariant to display timestep partitions and can be reset/replayed',()=>{
  const a=new ThermalEpisode(nav,{thermalHeatingSeconds:3.5,thermalCoolingSeconds:11},17,'same');
  const b=new ThermalEpisode(nav,{thermalHeatingSeconds:3.5,thermalCoolingSeconds:11},17,'same');
  for(const action of [{type:'wait',duration:6},{type:'moveTo',viewpoint:'operate'},
    {type:'suppress',target:'tv',duration:5},{type:'wait',duration:12}]) {
    a.command(action);b.command(action);
    while(a.pending)a.advance(1/60,{stopAtActionEnd:true});
    while(b.pending)b.advance(.37,{stopAtActionEnd:true});
  }
  assert.deepEqual(a.export(),b.export());assert.deepEqual(replayThermal(a.export(),nav).state(),a.state());
  a.reset({},17,'reset');assert.equal(a.fields().heat,0);assert.equal(a.fields().stoveHeat,0);
});

test('timeout evaluates the current integrated heat; invalid constants and schema are rejected',()=>{
  const e=new ThermalEpisode(nav,{duration:7},17),same=new ThermalEpisode(nav,{duration:20},17);
  e.command({type:'wait',duration:10});same.command({type:'wait',duration:10});
  while(!e.done){e.step();same.step();}
  assert.equal(e.time,7);assert.equal(e.fields().heat,same.fields().heat);
  assert.deepEqual(replayThermal(e.export(),nav).state(),e.state());
  for(const thermalHeatingSeconds of [0,-1,Infinity,121])assert.throws(()=>new ThermalEpisode(nav,{thermalHeatingSeconds}));
  assert.throws(()=>replayThermal(new EpisodeV2(nav).export(),nav),/schema/);
});

test('new thermal parameters/state do not enter the public policy input or change V2 behavior',()=>{
  const e=new ThermalEpisode(nav,{thermalHeatingSeconds:3},17);
  e.elapse(6);const input=policyInput(e.proprioception(),[]);
  assert.ok(!JSON.stringify(input).includes('thermalHeatingSeconds'));
  assert.ok(!JSON.stringify(input).includes('surfaceHeat'));
  const original=new EpisodeV2(nav,{},17);original.elapse(6);assert.equal(original.fields().heat,1);
  assert.ok(e.fields().heat<1);assert.equal(original.export().schema,'fire-episode-v2');
});
