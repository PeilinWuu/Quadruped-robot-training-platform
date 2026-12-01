import {policyInput as fixedInput,validateAction as fixedValidate} from './protocol.mjs';
export const PROTOCOL='fire-policy-candidates-v1';
const idPattern=/^t\d+-p-?\d+_-?\d+-s[01]:(tv|stove):(observe|work):\d+$/;
export function validateAction(a,catalog){
 if(a?.type==='survey'){
  if(Object.keys(a).length!==2||!Array.isArray(a.targets)||a.targets.length<1||a.targets.length>2||a.targets.some(t=>!['tv','stove'].includes(t))||new Set(a.targets).size!==a.targets.length)return 'invalid-survey-plan';
  return null;
 }
 if(a?.type!=='moveTo')return fixedValidate(a);
 if(Object.keys(a).length!==2||!Object.hasOwn(a,'viewpoint')||typeof a.viewpoint!=='string'||!idPattern.test(a.viewpoint))return 'invalid-candidate-action';
 if(catalog&&!catalog.candidates.some(c=>c.id===a.viewpoint))return 'stale-or-unknown-candidate';
 return null;
}
export function rebindCandidateAction(action,observedCatalog,currentCatalog){
 if(action?.type!=='moveTo')return {action,rebound:false};
 const observed=observedCatalog?.candidates?.find(candidate=>candidate.id===action.viewpoint);
 if(!observed)return null;
 const current=currentCatalog?.candidates?.find(candidate=>candidate.id===action.viewpoint);
 if(current)return {action,rebound:false};
 const replacement=currentCatalog?.candidates?.filter(candidate=>candidate.target===observed.target&&candidate.role===observed.role)
  .sort((a,b)=>a.pathLength-b.pathLength||(b.geometricVisibility??0)-(a.geometricVisibility??0))[0];
 return replacement?{action:{...action,viewpoint:replacement.id},rebound:true,from:observed.id,to:replacement.id}:null;
}
export function candidateInput(proprioception,packets,history,catalog,{includeCues=false,recentViews=[]}={}){
 const boundedHistory=history.slice(-20),safeHistory=boundedHistory.map(h=>({...h,action:h.action.type==='survey'?{type:'wait',duration:1}:h.action}));
 const out=fixedInput(proprioception,packets,safeHistory,{includeCues});
 out.history.forEach((h,i)=>{h.action=structuredClone(boundedHistory[i].action);});
 out.protocol=PROTOCOL;out.proprioception.cameraTarget=proprioception.cameraTarget;
 out.map={targets:catalog.targets,normalObservationWindow:12,thermalScale:'relative 0..1; not Celsius',
  candidates:structuredClone(catalog),skills:{type:'geometry-work-envelope',minimumDistance:catalog.limits.workMin,maximumDistance:catalog.limits.workMax},
  cameraControl:'Arrival aims the two onboard cameras at the selected mapped target. Fixed camera remains fixed.'};
 out.recentViews=structuredClone(recentViews);
 return out;
}
