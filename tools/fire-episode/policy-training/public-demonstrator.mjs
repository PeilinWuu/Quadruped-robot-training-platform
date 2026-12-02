import {bestCandidate, suppressionReceipts} from './features.mjs';
import {fixedRgbOcclusionAdjusted} from '../candidate-executor.mjs';

const wait = duration => ({type:'wait',duration});
const report = conclusion => ({type:'report',conclusion});

// The initial camera aim and every subsequent sample are public observations.
export function demonstrate(input, initialTarget, previousDecisions) {
 const {proprioception:p,verificationStatus:status,history,publicFrames} = input;
 const treatments = suppressionReceipts(history);
 const target = treatments.at(-1)?.action.target ?? initialTarget;
 const current = publicFrames.at(-1);
 const targetState = input.map.targets.find(row=>row.id===target);
 const observe = bestCandidate(input,target,'observe');
 const work = bestCandidate(input,target,'work');
 const aimed = p.cameraTarget===target && targetState?.currentGeometricVisibility>=.222;
 const rgb = current?.rgb?.warmChangePixels ?? 0;
 const fixedAnomaly=rgb>(target==='stove'?150:550);
 const adjusted=fixedRgbOcclusionAdjusted(current,input.publicFrames,target,initialTarget,input.referenceScreenPresent);
 const warm=fixedAnomaly&&!adjusted;
 const hot = aimed && (current?.thermal?.hotPixels ?? 0)>0;
 const last = treatments.at(-1)?.result.steps?.findLast(step=>step.action.type==='suppress');
 const afterTreatment = last ? (p.tick-last.finishedTick)*.05 : 0;

 if (!status.normalWindowReached) return wait(12);
 if (!aimed && observe && (!status.spacedCoolOrNormalPairReady || warm || treatments.length)) {
  const alreadySurveyed = history.some(row=>row.action.type==='survey'&&row.action.targets.includes(target));
  if (!alreadySurveyed && !treatments.length) return {type:'survey',targets:[target]};
  if (observe.pathLength>.05 || p.cameraTarget!==target) return {type:'moveTo',viewpoint:observe.id};
 }
 if (!treatments.length && status.spacedCoolOrNormalPairReady && !warm) return report('normal');

 // The stove's normal blue burner also heats the surface. Require an RGB anomaly there.
 const activeEvidence = warm || (target==='tv' && hot && !treatments.length);
 if (treatments.length && !activeEvidence) {
  if (afterTreatment>=18 && status.spacedCoolOrNormalPairReady) return report('controlled');
  return wait(afterTreatment<18?6:12);
 }
 if (activeEvidence && aimed && current?.valid && work) {
  const used = treatments.reduce((sum,t)=>sum+t.used,0);
  const attempts = previousDecisions.filter(row=>row.action.type==='suppressAndVerify'&&row.action.target===target);
  const first = attempts[0]?.frame;
  const noVisibleImprovement = first && (target==='stove' || hot) &&
   rgb >= .85*(first.rgb?.warmChangePixels ?? 0) &&
   (current.thermal?.peakRelative ?? 0) >= (first.thermal?.peakRelative ?? 0)-.035;
  if (treatments.length>=2 && used>=10-1e-6 && noVisibleImprovement) return report('unresolved');
  const duration = Math.min(5,Math.floor(p.resources+1e-8));
  if (duration>=1) return {type:'suppressAndVerify',target,duration,verifySeconds:10};
 }
 return wait(6);
}
