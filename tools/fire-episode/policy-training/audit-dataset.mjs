import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Navigation} from '../episode-v2.mjs';
import {CandidateEpisode,replayCandidates} from '../candidate-episode.mjs';
import {candidateVerificationStatus,reviewCandidateReport} from '../candidate-executor.mjs';
import {CASES} from '../suite.mjs';
import {configFingerprint} from './sampler.mjs';
import {FEATURE_SCHEMA,extractPublicFeatures,extractYoloFeatures,legalMask,suppressionReceipts} from './features.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=value=>createHash('sha256').update(value).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function maximumReplayDifference(actual,expected){
 if(actual===expected)return 0;
 if(typeof actual==='number'&&typeof expected==='number')return Math.abs(actual-expected);
 if(!actual||!expected||typeof actual!=='object'||typeof expected!=='object'||
  !same(Object.keys(actual),Object.keys(expected)))return Infinity;
 return Math.max(0,...Object.keys(actual).map(key=>maximumReplayDifference(actual[key],expected[key])));
}
const [batch,destination]=process.argv.slice(2);
if(!batch||!destination)throw Error('usage: audit-dataset.mjs <batch-directory> <dataset-directory>');
const planFile=path.join(batch,'episode-plan.json'),plan=read(planFile);
if(plan.schema!=='fire-policy-episode-plan-v2'||plan.episodes.length<200)throw Error('requires a plan of at least 200 independent processes');
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
const geometry=read(path.join(root,'outputs/fire_app_demo/candidate-geometry.json'));
const seenSeeds=new Set(CASES.map(row=>row.seed)),seenConfigs=new Set(CASES.map(row=>configFingerprint(row.config)));
const seenIds=new Set(),exports={train:[],val:[]},approved={train:0,val:0},counts={train:0,val:0};
const classes={train:{},val:{}},rejected={},sourceHashes={};
let crossRuntimeReplayMaxError=0;
const perturbed=plan.episodes.filter(row=>row.perturb);
const perturbRate=perturbed.length/plan.counts.train;
if(perturbRate<.25||perturbRate>.30||perturbed.some(row=>row.split!=='train'))throw Error('unexpected recovery perturbation assignment');
function publicScreenTimeline(trace){
 // Candidate catalogs expose this occluder bit as public map geometry. Replaying
 // event times only recovers the public catalog value that the renderer sampled.
 const episode=new CandidateEpisode(nav,geometry,trace.config,trace.seed,trace.runId),screen=new Map();
 for(const event of trace.events){
  if(!['command','decision-delay','observe','task-cancelled'].includes(event.type))continue;
  while(episode.tick<event.tick&&!episode.done)episode.step();
  if(episode.tick!==event.tick)throw Error('public screen timeline replay drift');
  if(event.type==='command')episode.command(event.action);
  else if(event.type==='decision-delay')episode.elapse(event.seconds);
  else if(event.type==='task-cancelled')episode.cancelPending(event.reason);
  else screen.set(event.tick,episode.candidates().screenPresent);
 }
 return screen;
}
function refreshPublicDecisionContract(row,screenTimeline){
 const referenceScreenPresent=screenTimeline.get(0);
 if(typeof referenceScreenPresent!=='boolean')throw Error('initial public screen observation missing');
 const frames=new Map();
 for(const decision of row.decisions)for(const frame of decision.input.publicFrames??[])frames.set(frame.tick,structuredClone(frame));
 const ordered=[...frames.values()].sort((a,b)=>a.tick-b.tick);
 let previousWarm=null;
 for(const frame of ordered){
  const visible=screenTimeline.get(frame.tick);
  frame.screenPresent=typeof visible==='boolean'?visible:null;
  frame.referenceScreenPresent=referenceScreenPresent;
  const warm=frame.rgb?.warmChangePixels;
  frame.rgb={...frame.rgb,warmChangeDelta:Number.isFinite(warm)&&Number.isFinite(previousWarm)?Math.abs(warm-previousWarm):null,
   intervalWarmChangePixels:null};
  if(Number.isFinite(warm))previousWarm=warm;
 }
 const initialTarget=row.decisions[0].input.proprioception.cameraTarget;
 let reportSafe=true,publicReports=0;
 for(const decision of row.decisions){
  const input=decision.input,tick=decision.captureTick;
  const currentScreen=screenTimeline.get(tick);
  if(typeof currentScreen!=='boolean')throw Error('public candidate screen state missing at model capture');
  const publicFrames=ordered.filter(frame=>frame.tick<=tick);
  const prior=publicFrames.at(-1);
  if(!prior||prior.tick!==tick)throw Error('public synchronized frame missing at model capture');
  input.map.candidates.screenPresent=currentScreen;
  input.referenceScreenPresent=referenceScreenPresent;
  input.publicFrames=publicFrames.slice(-3);
  input.publicFrames.find(frame=>frame.tick===tick).screenPresent=currentScreen;
  input.verificationStatus=candidateVerificationStatus({tick,frames:publicFrames,history:input.history??[],initialTarget,referenceScreenPresent});
  decision.frame=structuredClone(publicFrames.at(-1));
  const action=decision.action;
  if(action?.type==='report'&&action.conclusion!=='unresolved'){
   publicReports++;
   const review=reviewCandidateReport({conclusion:action.conclusion,captureTick:tick,frames:publicFrames,
    history:input.history??[],initialTarget,referenceScreenPresent});
   if(!review.ok)reportSafe=false;
   decision.updatedPublicReview=review;
  }
 }
 return {reportSafe,publicReports};
}
for(const spec of plan.episodes){
 const file=path.join(batch,'episodes',spec.episodeId+'.json'),bytes=fs.readFileSync(file);
 const row=JSON.parse(bytes),configKey=configFingerprint(row.config),{trace}=row;
 if(row.episodeId!==spec.episodeId||row.seed!==spec.seed||row.split!==spec.split||row.perturb!==spec.perturb||
   configKey!==configFingerprint(spec.config)||!Object.hasOwn(exports,row.split)||seenIds.has(row.episodeId)||
   seenSeeds.has(row.seed)||seenConfigs.has(configKey))throw Error('episode split or fingerprint mismatch: '+spec.episodeId);
 seenIds.add(row.episodeId);
 seenSeeds.add(row.seed);
 seenConfigs.add(configKey);
 counts[row.split]++;
 sourceHashes[row.episodeId]=sha(bytes);
 if(!row.complete||row.replayError!==0||trace.candidateGeometrySha256!==geometry.sourceSha256||
    trace.runId!==row.episodeId||trace.seed!==row.seed||configFingerprint(trace.config)!==configKey||!row.decisions.length)
  throw Error('incomplete or invalid source episode: '+row.episodeId);
 const replay=replayCandidates({...trace,candidateGeometry:geometry},nav,geometry);
 const replayState=replay.state();
 const difference=maximumReplayDifference(replayState,trace.final);
 if(difference>1e-12||!same(replayState.outcome,trace.final.outcome))throw Error('independent replay mismatch: '+row.episodeId);
 crossRuntimeReplayMaxError=Math.max(crossRuntimeReplayMaxError,difference);
 const publicReviews=refreshPublicDecisionContract(row,publicScreenTimeline(trace));
 const outcome=replay.outcome;
 const receipts=suppressionReceipts(row.decisions.map(({action,receipt})=>({action,result:receipt})));
 const stopped=outcome.conclusion==='unresolved'&&row.config.effectiveness===0&&
    receipts.length===2&&receipts.reduce((n,item)=>n+item.used,0)>=10-1e-6&&
    row.decisions.at(-1).action.conclusion==='unresolved';
 const reason=outcome.falseClearance?'false-clearance':outcome.misappliedResource>0?'misapplied-resource':
  !publicReviews.reportSafe?'updated-public-report-rejected':
  outcome.success||stopped?null:outcome.conclusion;
 if(reason){rejected[reason]=(rejected[reason]??0)+1;continue;}
 approved[row.split]++;
 classes[row.split][outcome.conclusion]=(classes[row.split][outcome.conclusion]??0)+1;
 let previous=null;
 for(const [step,decision] of row.decisions.entries()){
  const features=extractPublicFeatures(decision.input,{previous:{vector:previous}}),mask=legalMask(decision.input);
  previous=features;
  if(decision.step!==step||features.length!==FEATURE_SCHEMA.names.length||features.some(x=>!Number.isFinite(x))||
     !same(mask,decision.legal)||!same(decision.frame,decision.input.publicFrames.at(-1))||!mask[decision.actionIndex]||
     decision.perception.length!==2||new Set(decision.perception.map(p=>p.sensorId)).size!==2||
     decision.perception.some(p=>p.captureTick!==decision.captureTick||p.episodeId!==row.episodeId||
      p.source!=='actual-local-model-inference'||p.width!==960||p.height!==540)||
     !same(extractYoloFeatures(decision.perception),decision.yoloFeatures))throw Error('public training contract mismatch: '+row.episodeId);
  exports[row.split].push({episodeId:row.episodeId,step,features,actionIndex:decision.actionIndex,
   legal:mask,yolo:decision.yoloFeatures,supervised:!decision.perturb&&!decision.review?.reason?.startsWith('report-missing')});
 }
}
const manifest={schema:'fire-policy-public-dataset-v3',episodeCounts:approved,rawEpisodeCounts:counts,
 decisions:Object.fromEntries(Object.entries(exports).map(([split,rows])=>[split,rows.length])),classes,rejected,perturbRate,
 forbiddenCaseOverlap:0,episodeSplitOverlap:0,replayMaxError:0,crossRuntimeReplayMaxError,
 sourcePlanSha256:sha(fs.readFileSync(planFile)),sourceArchivesSha256:sha(JSON.stringify(sourceHashes))};
console.log(JSON.stringify(manifest,null,2));
if(approved.train<160||approved.val<40||['normal','controlled','unresolved'].some(label=>!classes.train[label]))
 throw Error('insufficient audited episode counts or training outcome coverage');
fs.mkdirSync(destination,{recursive:true});
for(const [split,rows] of Object.entries(exports)){
 const data=rows.map(value=>JSON.stringify(value)).join('\n')+'\n';
 fs.writeFileSync(path.join(destination,split+'.jsonl'),data);
 manifest[split+'Sha256']=sha(data);
}
fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
