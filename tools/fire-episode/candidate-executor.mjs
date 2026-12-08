import {validateAction} from './candidate-protocol.mjs';
import {SENSOR_IDS} from './protocol.mjs';
import {executeSurvey} from './survey-executor.mjs';

export const canPrefetchCandidate=(action,group)=>group==='A'&&['moveTo','wait','suppress'].includes(action.type);
export function legacyProposalExpired(action,ageTicks,group){
 return action.type==='suppress'&&ageTicks>600||group==='A'&&action.type==='report'&&ageTicks>40;
}

export function delegateHandoffAction({target,canWork,candidates}){
 if(canWork(target).ok)return null;
 // The planner ranks reachable work candidates for each target.
 const work=candidates.find(candidate=>candidate.target===target&&candidate.role==='work');
 return work?{type:'moveTo',viewpoint:work.id}:{type:'survey',targets:[target]};
}

export function publicThermalNeedsRepeat({target,elapsedSeconds,resources,frames}){
 if(elapsedSeconds<4||resources<1||frames.length!==3)return false;
 return frames.every((frame,i)=>frame.valid&&frame.target===target&&frame.visibility>=.222&&
  frame.thermal?.hotPixels>0&&Number.isFinite(frame.thermal.peakRelative)&&
  (i===0||(frame.tick===frames[i-1].tick+40&&frame.thermal.peakRelative>=frames[i-1].thermal.peakRelative)));
}

function boundView(packets,tick){
 if(packets?.length!==3||packets.some((p,i)=>p.sensorId!==SENSOR_IDS[i]||p.tick!==tick||p.simTime!==tick*.05))
  throw Error('candidate executor requires synchronized current sensor packets');
 return {tick,packets:structuredClone(packets)};
}

// Movement and time always go through the same primitive command path as replay.
export async function executeCandidatePlan({action,proprioception,getCandidates,canWork,act,observe,targets,cancelled=()=>false,onPublicObservation,onImmediateObservation}){
 const invalid=validateAction(action,targets?{targets}:undefined);
 if(invalid)return {ok:false,reason:invalid,action:action?.type,steps:[],views:[]};
 if(action.type==='survey')return executeSurvey({targets:action.targets,allowedTargets:targets?.map(target=>target.id),getCandidates,move:act,observe,cancelled,ended:()=>proprioception().done});
 const steps=[],views=[];
 const receipt=(ok,reason)=>({ok,reason,action:action.type,steps,views});
 const interrupted=()=>cancelled()?'operator-stop':proprioception().done?'episode-ended':null;
 const run=async command=>{
  const startedTick=proprioception().tick;
  const result=await act(command);
  steps.push({action:command,startedTick,finishedTick:proprioception().tick,result});
  return interrupted()??(result?.ok?null:result?.reason??'primitive-failed');
 };
 const sample=async()=>views.push(boundView(await observe(),proprioception().tick));
 const sampleWindow=async(seconds,completeReason)=>{
  for(let elapsed=0;elapsed<seconds;){
   const duration=Math.min(2,seconds-elapsed);
   const failure=await run({type:'wait',duration});
   if(failure)return receipt(false,failure);
   await sample();
   elapsed+=duration;
   const decision=await onPublicObservation({phase:action.type,elapsedSeconds:elapsed,view:views.at(-1),steps});
   if(decision?.stop)return receipt(true,decision.reason);
  }
  return receipt(true,completeReason);
 };
 let reason=interrupted();
 if(reason)return receipt(false,reason);
 if(action.type==='wait'){
  if(onPublicObservation)return sampleWindow(action.duration,'observation-window-complete');
  // A single wait can gather both the intermediate and the final evidence.
  const middle=Math.floor(action.duration/2);
  for(const duration of [middle,action.duration-middle]){
   reason=await run({type:'wait',duration});
   if(reason)return receipt(false,reason);
   await sample();
  }
  return receipt(true,'observation-window-complete');
 }
 const {target,duration,verifySeconds}=action;
 const resourceReady=()=>proprioception().resources+1e-8>=Math.ceil(duration/.05)*.05;
 if(!resourceReady())return receipt(false,'insufficient-resource-for-duration');
 if(!canWork(target).ok){
  const best=getCandidates().find(candidate=>candidate.target===target&&candidate.role==='work');
  if(!best)return receipt(false,'no-reachable-work-candidate');
  reason=await run({type:'moveTo',viewpoint:best.id});
  if(reason)return receipt(false,reason);
 }
 const eligibility=canWork(target);
 if(!eligibility.ok)return receipt(false,eligibility.reason);
 if(!resourceReady())return receipt(false,'insufficient-resource-for-duration');
 reason=await run({type:'suppress',target,duration});
 if(reason)return receipt(false,reason);
 await sample();
 if(onImmediateObservation){
  const immediate=await onImmediateObservation({phase:action.type,elapsedSeconds:0,view:views.at(-1),steps});
  if(immediate?.stop)return receipt(true,immediate.reason);
 }
 if(onPublicObservation)return sampleWindow(verifySeconds,'suppression-verification-window-complete');
 // Keep the immediate post-treatment frame and a second frame two seconds before the end.
 for(const seconds of [verifySeconds-2,2]){
  reason=await run({type:'wait',duration:seconds});
  if(reason)return receipt(false,reason);
  await sample();
 }
 return receipt(true,'suppression-verification-window-complete');
}

const round=n=>Math.round(n*1000)/1000;
export function thermalPixels(pixels){
 let peak=20,hotPixels=0,signalPixels=0;
 for(let i=0;i<pixels.length;i+=4){
  const red=pixels[i];
  peak=Math.max(peak,red);
  if(red>22)signalPixels++;
  if(red>62)hotPixels++;
 }
 return {peakRelative:round(Math.max(0,(peak/255-.08)/.92)),hotPixels,signalPixels};
}

export function fixedRgbChanges(pixels,reference,{width=960,height=540,roi={x:0,y:0,width,height}}={}){
 if(!pixels||!reference||pixels.length!==width*height*4||reference.length!==width*height*4||
  !Number.isInteger(roi.x)||!Number.isInteger(roi.y)||!Number.isInteger(roi.width)||!Number.isInteger(roi.height)||
  roi.x<0||roi.y<0||roi.width<1||roi.height<1||roi.x+roi.width>width||roi.y+roi.height>height)
  throw Error('invalid fixed RGB frame or scan region');
 let warmChangePixels=0,blueChangePixels=0;
 for(let y=roi.y;y<roi.y+roi.height;y++)for(let x=roi.x;x<roi.x+roi.width;x++){
  const i=(y*width+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
  if(Math.abs(r-reference[i])+Math.abs(g-reference[i+1])+Math.abs(b-reference[i+2])<=65)continue;
  if(r>140&&r>g*1.12&&g>b*1.15)warmChangePixels++;
  if(b>100&&b>r*1.3&&b>g*1.1)blueChangePixels++;
 }
 return {warmChangePixels,blueChangePixels};
}

function suppressionReceipts(history){
 return history.filter(h=>['suppress','suppressAndVerify'].includes(h.action.type)&&
  (h.result?.used>0||h.result?.steps?.some(s=>s.action.type==='suppress'&&s.result?.used>0)));
}

export function candidateVerificationStatus({tick,frames,history,initialTarget,referenceScreenPresent=frames.find(f=>f.tick===0)?.screenPresent,stableHeatNormal=false}){
 const suppressionCount=suppressionReceipts(history).length;
 const conclusion=suppressionCount?'controlled':'normal';
 const latest=frames.at(-1);
 const review=reviewCandidateReport({conclusion,captureTick:latest?.tick??tick,frames,history,initialTarget,referenceScreenPresent,stableHeatNormal});
 return {elapsedSimSeconds:tick*.05,normalWindowReached:tick>=240,observationTick:latest?.tick??null,suppressionCount,
  screenPresent:latest?.screenPresent??null,referenceScreenPresent:referenceScreenPresent??null,
  fixedRgbOcclusionAdjusted:review.fixedRgbOcclusionAdjusted===true,
  conclusion,spacedCoolOrNormalPairReady:review.ok,reason:review.reason.replace(/^report-/,''),
  ...(review.ok?{observationTicks:review.observationTicks}:{})};
}

// Frames are timestamped observations, with geometry from the public candidate catalog.
// Only the independent simulator scorer evaluates the hidden fire outcome.
export function fixedRgbOcclusionAdjusted(frame,frames,target,initialTarget,referenceScreenPresent){
 const threshold=target==='stove'?150:550;
 if(initialTarget!==target||!(frame?.rgb?.warmChangePixels>threshold)||referenceScreenPresent!==true||frame.screenPresent!==false)return false;
 const coldSamePose=f=>f.valid&&f.screenPresent===false&&f.referenceScreenPresent===true&&f.target===target&&
  f.visibility>=.222&&f.thermal?.hotPixels===0&&Array.isArray(f.robot)&&f.robot.length===2&&
  f.robot.every((value,index)=>Math.abs(value-frame.robot?.[index])<1e-5);
 if(!coldSamePose(frame))return false;
 const neighbors=frames.filter(other=>other!==frame&&coldSamePose(other)&&Math.abs(frame.tick-other.tick)>=40&&
  Math.abs(frame.tick-other.tick)<=200);
 const changeCount=(f,other)=>f.rgb?.warmChangeDelta??Math.abs((f.rgb?.warmChangePixels??0)-(other.rgb?.warmChangePixels??0));
 return neighbors.some(other=>Math.abs((frame.rgb?.warmChangePixels??0)-(other.rgb?.warmChangePixels??0))<=100&&
  changeCount(frame,other)<=100&&changeCount(other,frame)<=100&&
  (frame.rgb?.intervalWarmChangePixels??changeCount(frame,other))<=150&&
  (other.rgb?.intervalWarmChangePixels??changeCount(other,frame))<=150);
}

export function reviewCandidateReport({conclusion,captureTick,frames,history,initialTarget,referenceScreenPresent=frames.find(f=>f.tick===0)?.screenPresent,conflictingAction=false,stableHeatNormal=false}){
 if(conclusion==='unresolved')return {ok:true,reason:'unresolved-report'};
 if(conflictingAction)return {ok:false,reason:'report-conflicting-action-since-capture'};
 const latest=frames.at(-1);
 if(!latest?.valid)return {ok:false,reason:'report-current-sensors-unavailable'};
 const lastSuppression=suppressionReceipts(history).at(-1);
 if(conclusion==='controlled'&&!lastSuppression)return {ok:false,reason:'report-no-observed-suppression'};
 if(conclusion==='normal'&&lastSuppression)return {ok:false,reason:'report-normal-after-resource-use'};
 if(conclusion==='normal'&&latest.tick<240)return {ok:false,reason:'report-normal-window-incomplete'};
 const target=lastSuppression?.action.target??initialTarget;
 const earliest=lastSuppression?.result.steps?.find(s=>s.action.type==='suppress')?.finishedTick??lastSuppression?.finishedTick??0;
 const normalSurface=stableHeatNormal&&conclusion==='normal';
 const thermalRequired=conclusion==='controlled'||target==='tv'||normalSurface;
 let occlusionAdjusted=false;
 const judge=frame=>{
  if(!frame.valid)return 'report-sensors-unavailable';
  if(thermalRequired){
   if(frame.target!==target||frame.visibility<.222)return 'report-target-surface-not-observable';
   if(!frame.thermal)return 'report-sensors-unavailable';
   if(!normalSurface&&frame.thermal.hotPixels>0)return 'report-current-surface-still-hot';
   if(normalSurface&&(!frame.rgb||!Number.isFinite(frame.rgb.warmChangePixels)||
    frame.rgb.warmChangePixels>150||frame.rgb.intervalWarmChangePixels>100))return 'report-current-rgb-anomaly';
  }
  // Fixed RGB is informative for the mapped room it actually covers.
  if(initialTarget===target&&frame.rgb.warmChangePixels>(target==='stove'?150:550)){
   if(fixedRgbOcclusionAdjusted(frame,frames,target,initialTarget,referenceScreenPresent))occlusionAdjusted=true;
   else return 'report-current-rgb-anomaly';
  }
  if(!thermalRequired)return frame.rgb.blueChangePixels>70?null:'report-normal-burner-evidence-unavailable';
  return null;
 };
 const problem=judge(latest);
 if(problem)return {ok:false,reason:problem};
 const samePose=frame=>!thermalRequired||frame.robot.every((v,i)=>Math.abs(v-latest.robot[i])<1e-5);
 const prior=frames.findLast(f=>f.tick>=earliest&&f.tick<=latest.tick-40&&samePose(f)&&!judge(f));
 if(!prior||latest.tick-prior.tick>200)
  return {ok:false,reason:'report-missing-spaced-observations',
   canRefresh:frames.some(f=>f.tick>=earliest&&f.tick<=captureTick&&samePose(f)&&!judge(f))};
 if(thermalRequired&&latest.thermal.peakRelative-prior.thermal.peakRelative>.035)return {ok:false,reason:'report-surface-warming'};
 if(normalSurface&&Math.abs(latest.thermal.peakRelative-prior.thermal.peakRelative)>.035)
  return {ok:false,reason:'report-surface-warming'};
 return {ok:true,reason:'report-public-evidence-confirmed',observationTicks:[prior.tick,latest.tick],
  ...(occlusionAdjusted?{fixedRgbOcclusionAdjusted:true}:{})};
}

export async function confirmCandidateReport({observe,review,wait,canContinue=()=>true}){
 await observe();
 const result=review();
 if(!result.canRefresh||!canContinue())return result;
 // Refresh a formerly usable observation pair after a long response, within one bounded wait.
 const waited=await wait({type:'wait',duration:2});
 if(!waited.ok)return waited;
 await observe();
 return review();
}
