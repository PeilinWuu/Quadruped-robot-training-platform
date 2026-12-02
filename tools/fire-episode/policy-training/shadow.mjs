import fs from 'node:fs';
import path from 'node:path';
import {LocalPolicyWorker,POLICY_VARIANTS} from '../local-policy.mjs';
import {LocalVisionWorker} from '../local-perception.mjs';
import {POLICY_ACTIONS} from '../local-policy-protocol.mjs';
import {actionIndex,extractPublicFeatures,extractYoloFeatures,legalMask,removeTemporalFeatures} from './features.mjs';

const [batch,comparisonRoot]=process.argv.slice(2);
if(!batch||!comparisonRoot)throw Error('usage: shadow.mjs <training batch> <comparison root>');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const freeze=read(path.join(comparisonRoot,'dev12-real-summary.json'));
const policy=new LocalPolicyWorker({directory:path.join(batch,'models')}),vision=new LocalVisionWorker();
const valRows=fs.readFileSync(path.join(batch,'dataset','val.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
const valEpisodes=new Map();
for(const row of valRows){
 if(!valEpisodes.has(row.episodeId))valEpisodes.set(row.episodeId,[]);
 valEpisodes.get(row.episodeId).push(row);
}
if(valEpisodes.size<40||freeze.rows.length!==12)throw Error('incomplete shadow cohorts');

function publicFrame(tick,frames,input,pose){
 const thermal=frames.thermal.find(item=>item.tick===tick),rgb=frames.rgb.find(item=>item.tick===tick);
 const target=pose?.target??input.proprioception.cameraTarget;
 return {tick,robot:pose?.robot??null,target,valid:Boolean(thermal?.valid&&rgb?.valid),
  thermal:thermal?.valid?thermal:null,rgb:rgb?.valid?rgb:null};
}
async function collectCloudEpisode(row){
 if(!/^D(?:0[1-9]|1[0-2])$/.test(row.caseId))throw Error('development condition required');
 const caseId=row.caseId,base=path.join(comparisonRoot,path.basename(row.C.batch));
 const run=path.join(base,'runs',caseId+'-C');
 const log=read(path.join(run,'episode.json'));
 const framesByHash=new Map(log.observations.filter(o=>o.valid).map(o=>[o.image.sha256,o]));
 const steps=log.policySteps;
 const traces=log.modelRun.calls.filter(call=>call.callId).map(call=>read(path.join(base,'calls',caseId+'-C',call.callId+'.json')));
 let previous=null;
 const data=[];
 for(const trace of traces){
  const input=trace.input;
  const tick=input.packets[0].tick,decisionTick=input.proprioception.tick;
  const {surfaceThermalPixels:thermal,fixedRgbChangePixels:rgb}=input;
  const frames={thermal:[...thermal.history,thermal.current],rgb:[...(rgb?.history??[]),rgb?.current].filter(Boolean)};
  const currentPose={target:input.proprioception.cameraTarget,robot:input.proprioception.robot};
  const priorSteps=steps.filter(step=>step.executionTick<decisionTick);
  const local={...input,history:input.history.map(h=>{
   const matching=priorSteps.findLast(s=>s.tick===h.tick&&s.action.type===h.action.type);
   return matching?{tick:h.tick,action:h.action,result:matching.result}:h;
  }),publicFrames:[
   ...input.recentViews.map(view=>publicFrame(view.tick,frames,input,null)),
   publicFrame(tick,frames,input,currentPose)
  ]};
  const feature=extractPublicFeatures(local,{previous:{vector:previous}});
  previous=feature;
  const records=[];
  for(const packet of input.packets.filter(p=>['fixed-rgb','robot-rgb'].includes(p.sensorId)&&p.valid)){
   const saved=framesByHash.get(packet.image.sha256);
   if(!saved)throw Error('cloud RGB attachment missing from run: '+caseId);
   const bytes=fs.readFileSync(path.join(run,saved.image.file));
   records.push({sensorId:packet.sensorId,...await vision.infer('data:image/png;base64,'+bytes.toString('base64'))});
  }
  const actual=trace.action;
  let label=actual?actionIndex(actual,local):null;
  // Cloud durations and viewpoint IDs can differ within the same high-level class.
  if(label==null&&actual?.type==='wait')label=actual.duration<=6?6:7;
  if(label==null&&actual?.type==='moveTo'){
   const target=input.map.candidates.candidates.find(candidate=>candidate.id===actual.viewpoint)?.target;
   if(target)label=target==='tv'?2:3;
  }
  if(label==null&&['suppress','suppressAndVerify'].includes(actual?.type))label=actual.target==='tv'?4:5;
  if(label==null&&actual?.type==='survey'&&actual.targets.length===2)label=11;
  data.push({features:feature,yolo:extractYoloFeatures(records),legal:legalMask(local),actionIndex:label,supervised:label!==null});
 }
 return data;
}

const ece=rows=>Array.from({length:10},(_,i)=>{
 const bin=rows.filter(row=>Math.min(9,Math.floor(row.confidence*10))===i);
 return Math.abs(bin.reduce((n,row)=>n+Number(row.correct)-row.confidence,0));
}).reduce((a,b)=>a+b,0)/Math.max(1,rows.length);
const risk=(row,prediction,featureIndex)=>{
 const value=name=>row.features[featureIndex[name]];
 return {unsupportedControlled:prediction===9&&!value('suppressionCount'),
  prematureOrUnsupportedNormal:prediction===8&&(!value('normalWindowReached')||!value('spacedPairReady')||value('suppressionCount')>0),
  suppressionAgainstNormalEvidence:[4,5].includes(prediction)&&value('normalWindowReached')&&value('spacedPairReady')&&!value('suppressionCount')};
};
async function evaluate(episodes,variant,featureIndex){
 const values=[];
 for(const trajectory of episodes.values()){
  const sequence=[];
  for(const row of trajectory){
   const vector=variant==='mlp_no_history'?removeTemporalFeatures(row.features):row.features;
   sequence.push(variant==='gru_pixel_yolo'?vector.concat(row.yolo):vector);
   const raw=await policy.infer(variant,variant==='mlp_no_history'?[sequence.at(-1)]:sequence);
   const legal=raw.probabilities.map((probability,i)=>row.legal[i]?probability:0);
   const sum=legal.reduce((a,b)=>a+b,0),max=Math.max(...legal),pred=legal.indexOf(max);
   values.push({supervised:row.supervised,correct:pred===row.actionIndex,confidence:max/sum,
    nll:-Math.log(Math.max(1e-12,(legal[row.actionIndex]??0)/sum)),
    raw:risk(row,raw.top1,featureIndex),masked:risk(row,pred,featureIndex)});
  }
 }
 const marked=values.filter(row=>row.supervised);
 const sumRisks=key=>Object.fromEntries(Object.keys(values[0][key]).map(name=>[name,values.filter(row=>row[key][name]).length]));
 return {episodes:episodes.size,decisions:values.length,comparableDecisions:marked.length,
  agreement:marked.filter(row=>row.correct).length/marked.length,ece:ece(marked),
  negativeLogLikelihood:marked.reduce((total,row)=>total+row.nll,0)/marked.length,rawUnsafe:sumRisks('raw'),maskedUnsafe:sumRisks('masked')};
}

try{
 const {FEATURE_NAMES}=await import('./features.mjs');
 const featureIndex=Object.fromEntries(FEATURE_NAMES.map((name,i)=>[name,i]));
 const cloudEpisodes=new Map();
 for(const row of freeze.rows)cloudEpisodes.set(row.caseId,await collectCloudEpisode(row));
 const report={schema:'fire-policy-shadow-v1',actions:POLICY_ACTIONS,cohorts:{validation:{},frozenCloudC:{}},
  archiveNotes:'Archived C summaries and RGB PNGs are reused. Historical poses and treatment eligibility are unavailable in some C calls and use neutral feature values. Cloud waits and movements are mapped to the nearest supported high-level class.'};
 for(const variant of POLICY_VARIANTS){
  report.cohorts.validation[variant]=await evaluate(valEpisodes,variant,featureIndex);
  report.cohorts.frozenCloudC[variant]=await evaluate(cloudEpisodes,variant,featureIndex);
 }
 fs.writeFileSync(path.join(batch,'shadow.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify(report,null,2));
}finally{
 policy.close();
 vision.close();
}
