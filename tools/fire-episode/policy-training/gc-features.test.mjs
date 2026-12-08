
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {gcDirectiveMasksAction,selectLegalPrediction} from '../local-policy-protocol.mjs';
import {
 GC_ACTIONS,GC_FEATURE_NAMES,GC_FEATURE_SCHEMA,GC_YOLO_FEATURE_NAMES,decodeGcAction,
 extractGoalConditionedFeatures,gcActionIndex,gcLegalMask,
} from './gc-features.mjs';

const point = [2,3];
const fixture = () => ({
 proprioception:{robot:point,heading:.2,cameraTarget:'tv',tick:600,simTime:30,resources:12.75},
 map:{targets:[{id:'tv',position:[4,1,5],currentGeometricVisibility:.75,
  observationCandidates:1,workCandidates:1}],candidates:{screenPresent:false,candidates:[
  {id:'observe-a',target:'tv',role:'observe',pathLength:1.4,geometricVisibility:.8},
  {id:'work-a',target:'tv',role:'work',pathLength:2.4,geometricVisibility:.9},
 ]}},
 fixedRgbTarget:'tv',referenceScreenPresent:true,canWork:{tv:true},
 history:[
  {tick:80,action:{type:'suppressAndVerify',target:'tv'},result:{ok:true,
   steps:[{action:{type:'suppress'},finishedTick:310,result:{used:5}}]}},
  {tick:370,action:{type:'suppress',target:'stove'},result:{ok:true,used:2}},
  {tick:500,action:{type:'wait',duration:6},result:{ok:true}},
 ],
 publicFrames:[400,480,600].map(tick=>({tick,valid:true,target:'tv',visibility:.8,robot:point,screenPresent:false,
  rgb:{warmChangePixels:800,blueChangePixels:0,warmChangeDelta:0,intervalWarmChangePixels:0},
  thermal:{hotPixels:0,signalPixels:350,peakRelative:.14}})),
});
const row = (input,goal='tv',options) => extractGoalConditionedFeatures(input,goal,options);
const field = (vector,name) => vector[GC_FEATURE_NAMES.indexOf(name)];

test('delegation selects the next legal GC action when long wait and normal rank highest',()=>{
 const input=fixture(),raw={probabilities:[0,0,.2,.1,.4,.3,0,0]};
 const choose=directive=>selectLegalPrediction(raw,input,
  index=>gcDirectiveMasksAction(index,directive)?null:decodeGcAction(index,input,'tv'),{actions:GC_ACTIONS,unresolved:7});
 assert.equal(choose(null).action.duration,12);
 const choice=choose('delegate_suppress');
 assert.equal(choice.action.type,'suppressAndVerify');
 assert.deepEqual(choice.probabilities.slice(4,6),[0,0]);
 assert.ok(choice.probabilities[3]>0);
});

test('GC schema names and actions match the model contract and exclude world pose and object slots',()=>{
 const schema = JSON.parse(fs.readFileSync(new URL('./gc-schema.json',import.meta.url)));
 assert.deepEqual(schema,{version:GC_FEATURE_SCHEMA,names:GC_FEATURE_NAMES,yolo:GC_YOLO_FEATURE_NAMES,actions:GC_ACTIONS});
 const features = [...schema.names,...schema.yolo];
 assert.equal(new Set(features).size,features.length);
 for(const name of features){
  assert.doesNotMatch(name,/^robot(?:X|Y|Z)(?![a-z])|^heading|^cameraTarget/);
  assert.doesNotMatch(name.replace(/([a-z])([A-Z])/g,'$1 $2'),/\btv\b|stove/i);
 }
 assert.equal(schema.yolo.length,10);
});

test('GC vector is exactly invariant to rigid room transforms and target renaming, including temporal features',()=>{
 const input = fixture();
 const previous = {vector:row(input)};
 input.publicFrames.at(-1).thermal.peakRelative = .16;
 const expected = row(input,'tv',{previous});
 assert.notEqual(field(expected,'thermalPeakDelta'),0);
 for(const [yaw,tx,tz] of [[0,13,-9],[Math.PI/2,0,0],[.738,-5,13],[-2.48,14,-2]]){
  const changed = structuredClone(input);
  const c = Math.cos(yaw),s = Math.sin(yaw);
  const transform = ([x,z]) => [tx+c*x+s*z,tz-s*x+c*z];
  changed.proprioception.robot = transform(changed.proprioception.robot);
  changed.proprioception.heading += yaw;
  const [x,y,z] = changed.map.targets[0].position;
  const [x2,z2] = transform([x,z]);
  changed.map.targets[0].position = [x2,y,z2];
  for(const frame of changed.publicFrames) frame.robot = transform(frame.robot);
  assert.deepEqual(row(changed,'tv',{previous}),expected);
  changed.map.targets[0].id = 'sofa';
  changed.proprioception.cameraTarget = 'sofa';
  changed.fixedRgbTarget = 'sofa';
  changed.canWork = {sofa:true};
  for(const frame of changed.publicFrames) frame.target = 'sofa';
  for(const candidate of changed.map.candidates.candidates) candidate.target = 'sofa';
  changed.history[0].action.target = 'sofa';
  assert.deepEqual(row(changed,'sofa',{previous}),expected);
 }
 const moved = structuredClone(input);
 moved.map.targets[0].position[0] += 1;
 assert.notEqual(field(row(moved),'goalDistance'),field(expected,'goalDistance'));
 assert.notEqual(field(row(moved),'goalBearingSin'),field(expected,'goalBearingSin'));
});

test('GC vector scopes receipts and imagery to the public goal and uses a spaced cool pair',()=>{
 const input = fixture();
 Object.defineProperty(input,'privateState',{get(){throw Error('hidden state read');}});
 assert.equal(field(row(input),'goalSuppressionCount'),.125);
 assert.equal(field(row(input),'goalResourceUsed'),.277777778);
 assert.equal(field(row(input),'spacedPairReady'),1);
 input.publicFrames.at(-1).thermal.hotPixels = 20;
 assert.equal(field(row(input),'verificationStillHot'),1);
 input.publicFrames.at(-1).target = 'stove';
 assert.equal(field(row(input),'thermalValid'),0);
 assert.equal(field(row(input),'verificationTargetUnobservable'),1);
 input.fixedRgbTarget = 'stove';
 assert.equal(field(row(input),'fixedRgbValid'),0);
});

test('GC decodes all eight action indices with goal-only geometry and bounded resources',()=>{
 const input = fixture();
 const actions = [
  {type:'survey',targets:['tv']},{type:'moveTo',viewpoint:'observe-a'},
  {type:'suppressAndVerify',target:'tv',duration:5,verifySeconds:10},
  {type:'wait',duration:6},{type:'wait',duration:12},
  ...['normal','controlled','unresolved'].map(conclusion=>({type:'report',conclusion})),
 ];
 assert.deepEqual(GC_ACTIONS.map((_,index)=>decodeGcAction(index,input,'tv')),actions);
 assert.deepEqual(actions.map(action=>gcActionIndex(action,input,'tv')),[0,1,2,3,4,5,6,7]);
 input.proprioception.resources = 2.99;
 assert.equal(decodeGcAction(2,input,'tv').duration,2);
 input.proprioception.resources = .99;
 assert.equal(gcLegalMask(input,'tv')[2],false);
 const selection = selectLegalPrediction({probabilities:[0,0,1,0,0,0,0,0]},input,
  (index,value)=>decodeGcAction(index,value,'tv'),{actions:GC_ACTIONS,unresolved:7});
 assert.equal(selection.actionIndex,7);
 assert.deepEqual(selection.action,actions[7]);
});
