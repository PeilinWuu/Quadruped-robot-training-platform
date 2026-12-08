
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRgbSentinel,normalDirectiveRecovery,reviewDelegatedSuppression} from './rgb-sentinel.mjs';
import {CandidateEpisode,replayCandidates} from './candidate-episode.mjs';
import {Navigation} from './episode-v2.mjs';
import {fixedRgbChanges} from './candidate-executor.mjs';

test('fixed RGB change statistics scan the full frame by default and accept bounded custom regions',()=>{
 const frame=new Uint8ClampedArray(960*540*4),reference=new Uint8ClampedArray(frame.length);
 const i=(450*960+100)*4;frame[i]=220;frame[i+1]=90;frame[i+2]=15;frame[i+3]=255;
 assert.deepEqual(fixedRgbChanges(frame,reference),{warmChangePixels:1,blueChangePixels:0});
 assert.deepEqual(fixedRgbChanges(frame,reference,{roi:{x:0,y:0,width:320,height:390}}),{warmChangePixels:0,blueChangePixels:0});
});

test('sentinel reads only fixed RGB statistics and fires on early anomaly or 12-second fallback',()=>{
 const anomaly=createRgbSentinel({threshold:550});
 anomaly.observe({tick:0,screenPresent:false,warmChangePixels:0,robotThermal:{hotPixels:9000}});
 assert.equal(anomaly.observe({tick:40,screenPresent:false,warmChangePixels:551,robotThermal:null}).triggerSimTime,2);
 const noHeat=createRgbSentinel({threshold:550});
 noHeat.observe({tick:0,screenPresent:false,warmChangePixels:0});
 assert.equal(noHeat.observe({tick:40,screenPresent:false,warmChangePixels:0,robotThermal:{hotPixels:99999}}),null);
 assert.equal(noHeat.observe({tick:240,screenPresent:false,warmChangePixels:0}).reason,'normal-window-elapsed');
 const screened=createRgbSentinel({threshold:1});
 screened.observe({tick:0,screenPresent:true,warmChangePixels:0});
 assert.equal(screened.observe({tick:40,screenPresent:true,warmChangePixels:4000}),null);
 assert.equal(screened.observe({tick:240,screenPresent:false,warmChangePixels:4000}).reason,'normal-window-elapsed');
});

test('early normal triage can fill the shared 12-second report window without another cloud decision',()=>{
 const sentinel=createRgbSentinel({threshold:10});
 sentinel.observe({tick:0,screenPresent:false,warmChangePixels:0});
 const trigger=sentinel.observe({tick:40,screenPresent:false,warmChangePixels:11});
 assert.equal(trigger.triggerSimTime,2);
 const remaining=Math.max(2,Math.ceil(12-trigger.triggerSimTime));
 assert.equal(trigger.triggerSimTime+remaining,12);
});

test('two normal directives conflicting with RGB anomaly terminate unresolved without another wait',()=>{
 const first=normalDirectiveRecovery({reason:'report-current-rgb-anomaly',commanderCalls:1,retryWaits:0});
 assert.equal(first.kind,'retriage');
 const second=normalDirectiveRecovery({reason:'report-current-rgb-anomaly',commanderCalls:2,retryWaits:0});
 assert.deepEqual(second,{kind:'unresolved',stopReason:'commander-normal-conflict-with-rgb-anomaly'});
 assert.notEqual(second.kind,'wait');
 assert.deepEqual(normalDirectiveRecovery({reason:'report-missing-spaced-observations',commanderCalls:2,retryWaits:1}),{kind:'wait',duration:6});
 assert.deepEqual(normalDirectiveRecovery({reason:'report-missing-spaced-observations',commanderCalls:2,retryWaits:2}),{kind:'unresolved',stopReason:'normal-directive-retry-limit:report-missing-spaced-observations'});
});

const coldFrame={valid:true,target:'tv',visibility:.222,thermal:{hotPixels:0},rgb:{warmChangePixels:550}};
const review=(latestFrame,commanderCalls=1,overrides={})=>
 reviewDelegatedSuppression({latestFrame,target:'tv',fixedEvidenceTarget:'tv',commanderCalls,...overrides});

test('delegated suppression proceeds on a hot target',()=>{
 assert.deepEqual(review({...coldFrame,thermal:{hotPixels:1}}),{kind:'proceed'});
});

test('first delegation conflicts with cold near-field evidence and requests a second decision',()=>{
 assert.deepEqual(review(coldFrame),{kind:'retriage',reason:'delegate-suppress-cold-target-retriage'});
});

test('a second cold delegation ends unresolved before handing off suppression',()=>{
 const frame={...coldFrame,target:'visual_target_1'};
 assert.deepEqual(review(frame,2,{target:frame.target,fixedEvidenceTarget:frame.target}),
  {kind:'unresolved',stopReason:'delegate-suppress-cold-target-conflict'});
});

test('occluded, wrong-target, or missing observations are not evidence of a cold target',()=>{
 for(const frame of [{...coldFrame,visibility:.221},{...coldFrame,target:'stove'},{...coldFrame,valid:false},
  {...coldFrame,thermal:null},{...coldFrame,thermal:{valid:false,hotPixels:0}},{...coldFrame,rgb:null}]){
  assert.deepEqual(review(frame),{kind:'proceed'});
 }
});

test('positive fixed RGB evidence prevents retriage only if that camera covers the commanded target',()=>{
 assert.deepEqual(review({...coldFrame,rgb:{warmChangePixels:551}}),{kind:'proceed'});
 const frame={...coldFrame,target:'stove',rgb:{warmChangePixels:151}};
 assert.deepEqual(review(frame,1,{target:'stove',fixedEvidenceTarget:'stove'}),{kind:'proceed'});
 assert.equal(review({...frame,rgb:{warmChangePixels:150}},1,{target:'stove',fixedEvidenceTarget:'stove'}).kind,'retriage');
 assert.equal(review({...frame,rgb:null},1,{target:'stove',fixedEvidenceTarget:'tv'}).kind,'retriage');
});

test('two-second fixed-sentinel atomic waits replay exactly in Chromium-compatible episode logs',()=>{
 const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
 const geometry=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_app_demo/candidate-geometry.json',import.meta.url)));
 const episode=new CandidateEpisode(nav,geometry,{scenario:'tv-benign'},17,'rgb-sentinel-replay');
 episode.command({type:'wait',duration:2});while(episode.pending)episode.step();
 episode.command({type:'wait',duration:2});while(episode.pending)episode.step();
 episode.command({type:'report',conclusion:'unresolved'});
 assert.deepEqual(replayCandidates(episode.export(),nav,geometry).state(),episode.state());
});
