
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRgbSentinel,normalDirectiveRecovery} from './rgb-sentinel.mjs';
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

test('two-second fixed-sentinel atomic waits replay exactly in Chromium-compatible episode logs',()=>{
 const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
 const geometry=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_app_demo/candidate-geometry.json',import.meta.url)));
 const episode=new CandidateEpisode(nav,geometry,{scenario:'tv-benign'},17,'rgb-sentinel-replay');
 episode.command({type:'wait',duration:2});while(episode.pending)episode.step();
 episode.command({type:'wait',duration:2});while(episode.pending)episode.step();
 episode.command({type:'report',conclusion:'unresolved'});
 assert.deepEqual(replayCandidates(episode.export(),nav,geometry).state(),episode.state());
});
