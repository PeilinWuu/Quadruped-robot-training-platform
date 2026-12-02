import test from 'node:test';import assert from 'node:assert/strict';
import {CASES} from '../suite.mjs';
import fs from 'node:fs';
import {createEpisodePlan,configFingerprint} from './sampler.mjs';
import {choosePolicyReply,POLICY_ACTIONS} from '../local-policy-protocol.mjs';
import {demonstrate} from './public-demonstrator.mjs';
import {FEATURE_SCHEMA,FEATURE_NAMES,REACTIVE_FEATURES,extractPublicFeatures,extractReactiveFeatures,extractYoloFeatures,maskAndDecodeAction,removeTemporalFeatures} from './features.mjs';

test('episode sampler is deterministic, disjoint from all fixed suite fingerprints, and split by whole episode',()=>{
 const a=createEpisodePlan({seed:98765}),b=createEpisodePlan({seed:98765});assert.deepEqual(a,b);assert.equal(a.episodes.length,200);
 assert.equal(a.episodes.filter(e=>e.split==='train').length,160);assert.equal(a.episodes.filter(e=>e.split==='val').length,40);
 const forbidden=new Set(CASES.map(c=>configFingerprint(c.config)));
 const fixedSeeds=new Set(CASES.map(c=>c.seed));
 assert.equal(new Set(a.episodes.map(e=>e.episodeId)).size,200);
 assert.equal(new Set(a.episodes.map(e=>e.seed)).size,200);
 assert.equal(new Set(a.episodes.map(e=>configFingerprint(e.config))).size,200);
 assert.equal(a.episodes.filter(e=>e.perturb).length,44);
 assert.equal(a.episodes.some(e=>e.perturb&&e.split==='val'),false);
 for(const e of a.episodes){assert.equal(forbidden.has(configFingerprint(e.config)),false);assert.equal(fixedSeeds.has(e.seed),false);assert.match(e.config.scenario,/^(tv|tv-benign|stove|stove-abnormal)$/);}
});
test('browser and Python feature schema artifact stay identical',()=>{
 const schema=JSON.parse(fs.readFileSync(new URL('./feature-schema.json',import.meta.url),'utf8'));assert.deepEqual(schema.names,FEATURE_NAMES);assert.deepEqual(schema,FEATURE_SCHEMA);
});
test('public feature extractor is fixed-width and mask only uses candidate and resource availability',()=>{
 const input={proprioception:{tick:240,simTime:12,resources:20,robot:[1,2],heading:.5,cameraTarget:'tv'},map:{targets:[{id:'tv',currentGeometricVisibility:.5,observationCandidates:1,workCandidates:1},{id:'stove'}],candidates:{candidates:[{id:'v1',target:'tv',role:'work',pathLength:2,geometricVisibility:.8}]}},
  verificationStatus:{normalWindowReached:true,elapsedSimSeconds:12,suppressionCount:0,spacedCoolOrNormalPairReady:true,reason:'public-evidence-confirmed'},history:[],packets:[],recentViews:[]};
 const vector=extractPublicFeatures(input);assert.equal(vector.length,FEATURE_NAMES.length);assert.ok(vector.every(Number.isFinite));
 assert.equal(maskAndDecodeAction(8,input)?.conclusion,'normal');assert.equal(maskAndDecodeAction(9,input)?.conclusion,'controlled');assert.equal(maskAndDecodeAction(4,input)?.type,'suppressAndVerify');assert.equal(maskAndDecodeAction(2,input)?.viewpoint,'v1');
 const treated={...input,verificationStatus:{...input.verificationStatus,normalWindowReached:false,suppressionCount:1},history:[{action:{type:'suppressAndVerify',target:'tv'},result:{used:5}}]};
 assert.equal(maskAndDecodeAction(8,treated)?.conclusion,'normal');assert.equal(maskAndDecodeAction(9,treated)?.conclusion,'controlled');
});
test('YOLO feature summarizer returns two fixed five-value public summaries',()=>{
 const v=extractYoloFeatures([{sensorId:'fixed-rgb',width:100,height:100,regions:[{confidence:.8,polygon:[[0,0],[20,0],[20,10],[0,10]]}]},{sensorId:'robot-rgb',width:100,height:100,regions:[]}]);
 assert.equal(v.length,10);assert.equal(v[0],.05);assert.equal(v[1],.8);assert.equal(v[2],.02);assert.ok(v.every(Number.isFinite));
});
test('no-history ablation zeros named temporal channels only',()=>{
 const vector=FEATURE_NAMES.map((_,i)=>i+1),ablated=removeTemporalFeatures(vector);
 FEATURE_NAMES.forEach((name,i)=>assert.equal(ablated[i],FEATURE_SCHEMA.temporal.includes(name)?0:vector[i]));
});
test('pure reactive ablation keeps only current geometry, pose and pixels',()=>{
 const vector=FEATURE_NAMES.map((_,i)=>i+1),reactive=extractReactiveFeatures(vector);
 assert.equal(reactive.length,REACTIVE_FEATURES.length);
 assert.deepEqual(reactive,REACTIVE_FEATURES.map(name=>vector[FEATURE_NAMES.indexOf(name)]));
 for(const excluded of ['tick','resources','verificationElapsed','normalWindowReached','suppressionCount','spacedPairReady','historyCount','historyResourceUsed','lastSuppress','thermalPeakDelta','rgbWarmDelta','fixedRgbOcclusionAdjusted'])
  assert.equal(REACTIVE_FEATURES.includes(excluded),false);
});
test('normal stove warmth does not trigger resource use in the demonstration',()=>{
 const p={tick:300,cameraTarget:'stove',resources:18};
 const input={proprioception:p,history:[],verificationStatus:{normalWindowReached:true,spacedCoolOrNormalPairReady:true},
  publicFrames:[{valid:true,thermal:{hotPixels:2000},rgb:{blueChangePixels:100,warmChangePixels:0}}],
  map:{targets:[{id:'stove',currentGeometricVisibility:1}],candidates:{candidates:[]}}};
 assert.deepEqual(demonstrate(input,'stove',[]),{type:'report',conclusion:'normal'});
});
test('two ineffective five-unit suppression skills produce a public unresolved stop',()=>{
 const frame={tick:900,valid:true,target:'tv',robot:[1,2],rgb:{warmChangePixels:700,blueChangePixels:0},
  thermal:{peakRelative:.5,hotPixels:400,signalPixels:1000}};
 const history=[500,700].map((finishedTick)=>({tick:finishedTick-100,action:{type:'suppressAndVerify',target:'tv',duration:5,verifySeconds:10},
  result:{ok:true,used:5,steps:[{action:{type:'suppress',target:'tv'},finishedTick,result:{used:5}}]}}));
 const input={proprioception:{tick:900,simTime:45,resources:8,cameraTarget:'tv'},history,
  verificationStatus:{normalWindowReached:true,spacedCoolOrNormalPairReady:false},
  publicFrames:[frame],map:{targets:[{id:'tv',currentGeometricVisibility:.8}],
   candidates:{candidates:[{id:'tv-work',target:'tv',role:'work',pathLength:.5,geometricVisibility:.8}]}}};
 const previous=[500,700].map((tick)=>({action:{type:'suppressAndVerify',target:'tv'},frame:{...frame,tick}}));
 assert.deepEqual(demonstrate(input,'tv',previous),{type:'report',conclusion:'unresolved'});
});
test('Hybrid gate sends one simulated request below threshold and zero at or above threshold',async()=>{
 let calls=0;
 const upgrade=async()=>({provider:'mock',sequence:++calls});
 const metadata={hybridThreshold:.8,hybridMarginThreshold:.1};
 assert.equal((await choosePolicyReply('H_hybrid',{confidence:.7,margin:.2},metadata,{},upgrade)).reason,'low-confidence');
 assert.equal((await choosePolicyReply('H_hybrid',{confidence:.9,margin:.05},metadata,{},upgrade)).reason,'low-margin');
 const clear={proprioception:{resources:10},verificationStatus:{spacedCoolOrNormalPairReady:true},history:[],publicFrames:[],packets:[]};
 assert.equal((await choosePolicyReply('H_hybrid',{confidence:.9,margin:.2},metadata,clear,upgrade)).upgraded,false);
 const stalled={...clear,verificationStatus:{spacedCoolOrNormalPairReady:false},history:[
  {action:{type:'suppressAndVerify',target:'tv'},result:{used:5}},
  {action:{type:'suppressAndVerify',target:'tv'},result:{used:5}}]};
 const stopped=await choosePolicyReply('H_hybrid',{confidence:.9,margin:.2},metadata,stalled,upgrade);
 assert.equal(stopped.reason,'repeated-suppression-without-verification');
 const capped=await choosePolicyReply('H_hybrid',{confidence:.01,margin:.01},metadata,stalled,upgrade,{used:2});
 assert.equal(capped.upgraded,false);
 assert.equal((await choosePolicyReply('L_yolo',{confidence:.01,margin:0},metadata,stalled,upgrade)).upgraded,false);
 assert.equal(calls,3);assert.equal(POLICY_ACTIONS.length,12);
});
