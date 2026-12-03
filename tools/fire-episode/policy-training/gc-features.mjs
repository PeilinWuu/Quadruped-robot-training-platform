import {bestCandidate, extractYoloFeatures, suppressionReceipts} from './features.mjs';

export const GC_FEATURE_SCHEMA = 'public-fire-goal-features-v1';
export const GC_ACTIONS = Object.freeze([
 'SURVEY_GOAL','MOVE_OBSERVE_GOAL','SUPPRESS_VERIFY_GOAL','WAIT_6','WAIT_12',
 'REPORT_NORMAL','REPORT_CONTROLLED','REPORT_UNRESOLVED',
]);

const actionTypes = ['survey','moveTo','suppress','wait','report'];
const reasons = ['WindowIncomplete','SensorsUnavailable','TargetUnobservable','StillHot','RgbAnomaly',
 'MissingPair','SurfaceWarming','Ready'];
export const GC_FEATURE_NAMES = Object.freeze([
 'goalDistance','goalBearingSin','goalBearingCos','aimedAtGoal','goalCurrentVisibility',
 'goalCanWork','goalObserveCount','goalWorkCount','goalBestObservePath','goalBestObserveVisibility',
 'goalBestWorkPath','goalBestWorkVisibility','screenPresent','referenceScreenPresent',
 'simTime','resources','normalWindowReached','goalSuppressionCount','goalResourceUsed',
 'timeSinceLastSuppressionOnGoal','spacedPairReady',...reasons.map(reason=>'verification'+reason),
 'historyCount',...actionTypes.map(type=>'history'+type[0].toUpperCase()+type.slice(1)+'Count'),
 ...actionTypes.map(type=>'last'+type[0].toUpperCase()+type.slice(1)),'lastActionOk',
 'thermalValid','thermalPeak','thermalHotPixels','thermalSignalPixels','thermalPeakDelta',
 'thermalHotDelta','recentThermalPeakDelta','fixedRgbValid','rgbWarmChanges','rgbBlueChanges',
 'rgbWarmDelta','rgbBlueDelta','recentWarmChangeDelta',
]);
export const GC_YOLO_FEATURE_NAMES = Object.freeze(['fixed','robot'].flatMap(sensor=>
 ['RegionCount','Confidence','Area','CenterU','CenterV'].map(name=>sensor+'Yolo'+name)));
export {extractYoloFeatures as extractGcYoloFeatures};

const num = value => Number.isFinite(value) ? value : 0;
const unit = value => Math.max(0,Math.min(1,num(value)));
const quantize = value => Number(num(value).toFixed(9)) || 0;
const samePose = (a,b) => Array.isArray(a) && a.length===2 && Array.isArray(b) && b.length===2 &&
 Math.hypot(a[0]-b[0],a[1]-b[1])<1e-5;
const typeOf = row => row?.action?.type==='suppressAndVerify' ? 'suppress' : row?.action?.type;

function publicGoalEvidence(frames, goal, fixedRgbApplies, referenceScreenPresent, receipts) {
 const current = frames.at(-1);
 const last = receipts.at(-1);
 const since = last?.result?.steps?.find(step=>step.action.type==='suppress')?.finishedTick ??
  last?.result?.finishedTick ?? last?.tick ?? 0;
 function cold(frame) {
  return frame?.valid && frame.target===goal && frame.visibility>=.222 && frame.thermal?.hotPixels===0;
 }
 function stableAfterScreen(frame) {
  return referenceScreenPresent===true && frame.screenPresent===false && cold(frame) && frames.some(other=>
   other.screenPresent===false && cold(other) && samePose(frame.robot,other.robot) &&
   Math.abs(frame.tick-other.tick)>=40 && Math.abs(frame.tick-other.tick)<=200 &&
   Math.abs(frame.rgb.warmChangePixels-other.rgb?.warmChangePixels)<=100 &&
   (frame.rgb.warmChangeDelta ?? 0)<=100 && (other.rgb?.warmChangeDelta ?? 0)<=100 &&
   (frame.rgb.intervalWarmChangePixels ?? 0)<=150 && (other.rgb?.intervalWarmChangePixels ?? 0)<=150);
 }
 function problem(frame) {
  if(!frame?.valid) return 'SensorsUnavailable';
  if(!last && frame.tick<240) return 'WindowIncomplete';
  const rgb = fixedRgbApplies ? frame.rgb : null;
  // Apply the same observable evidence rules to every goal. The runtime still
  // reviews actual reports using the shared Stage 2 safety supervisor.
  const blueOnly = !last && rgb?.blueChangePixels>70 && rgb.warmChangePixels<=150;
  if(blueOnly) return null;
  if(frame.target!==goal || frame.visibility<.222) return 'TargetUnobservable';
  if(!frame.thermal || !Number.isFinite(frame.thermal.hotPixels)) return 'SensorsUnavailable';
  if(frame.thermal.hotPixels>0) return 'StillHot';
  if(rgb?.warmChangePixels>550 && !stableAfterScreen(frame)) return 'RgbAnomaly';
  return null;
 }
 const reason = problem(current);
 if(reason) return reason;
 const prior = frames.findLast(frame => frame.tick>=since && current.tick-frame.tick>=40 &&
  current.tick-frame.tick<=200 && samePose(frame.robot,current.robot) && !problem(frame));
 if(!prior) return 'MissingPair';
 if(current.target===goal && prior.target===goal &&
  current.thermal?.peakRelative-prior.thermal?.peakRelative>.035) return 'SurfaceWarming';
 return 'Ready';
}

export function extractGoalConditionedFeatures(input, goalTarget, {previous}={}) {
 const p = input.proprioception;
 const catalog = input.map?.candidates;
 const goal = input.map?.targets?.find(target=>target.id===goalTarget);
 if(!goal || ![p?.robot?.[0],p?.robot?.[1],p?.heading,goal.position?.[0],goal.position?.[2]].every(Number.isFinite))
  throw Error('goal and robot require public planar geometry');
 const dx = goal.position[0]-p.robot[0], dz = goal.position[2]-p.robot[1];
 const distance = Math.hypot(dx,dz);
 const bearing = Math.atan2(-dz,dx)-p.heading;
 const observe = bestCandidate(input,goalTarget,'observe');
 const work = bestCandidate(input,goalTarget,'work');
 const history = input.history ?? [];
 const receipts = suppressionReceipts(history).filter(row=>row.action.target===goalTarget);
 const lastReceipt = receipts.at(-1);
 const lastSuppressFinish = lastReceipt?.result?.steps?.find(step=>step.action.type==='suppress')?.finishedTick ??
  lastReceipt?.result?.finishedTick ?? lastReceipt?.tick;
 const frames = input.publicFrames ?? [];
 const current = frames.at(-1);
 const sameTargetFrame = frames.findLast(frame => frame.tick<current?.tick && frame.target===goalTarget &&
  current.target===goalTarget && samePose(frame.robot,current.robot));
 const fixedApplies = input.fixedRgbTarget===goalTarget;
 const referenceScreen = fixedApplies && input.referenceScreenPresent===true;
 const reason = publicGoalEvidence(frames,goalTarget,fixedApplies,referenceScreen,receipts);
 const thermal = current?.target===goalTarget ? current.thermal : null;
 const rgb = fixedApplies ? current?.rgb : null;
 const priorThermal = sameTargetFrame?.thermal, priorRgb = fixedApplies ? sameTargetFrame?.rgb : null;
 const values = {
  goalDistance:unit(distance/10),goalBearingSin:distance>1e-8?Math.sin(bearing):0,
  goalBearingCos:distance>1e-8?Math.cos(bearing):1,aimedAtGoal:Number(p.cameraTarget===goalTarget),
  goalCurrentVisibility:unit(goal.currentGeometricVisibility),goalCanWork:Number(input.canWork?.[goalTarget]===true),
  goalObserveCount:unit(goal.observationCandidates/8),goalWorkCount:unit(goal.workCandidates/8),
  goalBestObservePath:unit(observe?.pathLength/20),goalBestObserveVisibility:unit(observe?.geometricVisibility),
  goalBestWorkPath:unit(work?.pathLength/20),goalBestWorkVisibility:unit(work?.geometricVisibility),
  screenPresent:Number(catalog?.screenPresent===true),referenceScreenPresent:Number(referenceScreen),
  simTime:unit(p.simTime/120),resources:unit(p.resources/18),normalWindowReached:Number(p.tick>=240),
  goalSuppressionCount:unit(receipts.length/8),goalResourceUsed:unit(receipts.reduce((sum,row)=>sum+row.used,0)/18),
  timeSinceLastSuppressionOnGoal:Number.isFinite(lastSuppressFinish)?unit((p.tick-lastSuppressFinish)/1200):0,
  spacedPairReady:Number(reason==='Ready'),historyCount:unit(history.length/20),
  lastActionOk:Number(history.at(-1)?.result?.ok===true),
  thermalValid:Number(Boolean(thermal)),thermalPeak:unit(thermal?.peakRelative),
  thermalHotPixels:unit(thermal?.hotPixels/10000),thermalSignalPixels:unit(thermal?.signalPixels/10000),
  fixedRgbValid:Number(Boolean(rgb)),rgbWarmChanges:unit(rgb?.warmChangePixels/4000),
  rgbBlueChanges:unit(rgb?.blueChangePixels/1000),
  recentThermalPeakDelta:thermal&&priorThermal?unit(thermal.peakRelative)-unit(priorThermal.peakRelative):0,
  recentWarmChangeDelta:rgb&&priorRgb?unit(rgb.warmChangePixels/4000)-unit(priorRgb.warmChangePixels/4000):0,
 };
 for(const kind of reasons) values['verification'+kind] = Number(reason===kind);
 for(const type of actionTypes) {
  const suffix = type[0].toUpperCase()+type.slice(1);
  values['history'+suffix+'Count'] = unit(history.filter(row=>typeOf(row)===type &&
   (type!=='suppress' || row.action.target===goalTarget)).length/8);
  values['last'+suffix] = Number(typeOf(history.at(-1))===type);
 }
 for(const [feature,valid,delta] of [
  ['thermalPeak','thermalValid','thermalPeakDelta'],['thermalHotPixels','thermalValid','thermalHotDelta'],
  ['rgbWarmChanges','fixedRgbValid','rgbWarmDelta'],['rgbBlueChanges','fixedRgbValid','rgbBlueDelta'],
 ]) {
  const old = previous?.vector;
  values[delta] = values[valid] && old?.[GC_FEATURE_NAMES.indexOf(valid)] ?
   values[feature]-old[GC_FEATURE_NAMES.indexOf(feature)] : 0;
 }
 return GC_FEATURE_NAMES.map(name=>quantize(values[name]));
}

export function decodeGcAction(index,input,goal) {
 if(!input.map?.targets?.some(target=>target.id===goal)) throw Error('unknown public goal');
 switch(index) {
  case 0: return bestCandidate(input,goal,'observe') ? {type:'survey',targets:[goal]} : null;
  case 1: {
   const candidate = bestCandidate(input,goal,'observe');
   return candidate ? {type:'moveTo',viewpoint:candidate.id} : null;
  }
  case 2: {
   const duration = Math.min(5,Math.floor(input.proprioception.resources));
   return duration>=1 && bestCandidate(input,goal,'work') ?
    {type:'suppressAndVerify',target:goal,duration,verifySeconds:10} : null;
  }
  case 3: case 4: return {type:'wait',duration:index===3?6:12};
  case 5: case 6: case 7: return {type:'report',conclusion:['normal','controlled','unresolved'][index-5]};
  default: throw Error('unknown goal-conditioned action index');
 }
}

export function gcLegalMask(input,goal) {
 return GC_ACTIONS.map((_,index)=>Boolean(decodeGcAction(index,input,goal)));
}

export function gcActionIndex(action,input,goal) {
 return GC_ACTIONS.findIndex((_,index)=> {
  const decoded = decodeGcAction(index,input,goal);
  return decoded && Object.keys(decoded).length===Object.keys(action).length &&
   Object.keys(decoded).every(key=>JSON.stringify(decoded[key])===JSON.stringify(action[key]));
 });
}
