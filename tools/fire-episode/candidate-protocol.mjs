import {policyInput as fixedInput,validateAction as fixedValidate} from './protocol.mjs';
export const PROTOCOL='fire-policy-candidates-v1';
export const EXPERIMENT_GROUPS=['A','B','C'];
export const ATOMIC_ACTIONS=['moveTo','suppress','wait','report'];
export const PLAN_ACTIONS=['survey','suppressAndVerify'];
const idPattern=/^t\d+-p-?\d+_-?\d+-s[01]:([a-z][a-z0-9_-]{0,31}):(observe|work):\d+$/;
export function validateAction(a,catalog,group){
 const targets=catalog?.targets?.map(target=>target.id)??['tv','stove'];
 if(group==='A'&&!ATOMIC_ACTIONS.includes(a?.type))return 'action-unavailable-in-group';
 if(a?.type==='suppressAndVerify'){
  const keys=['type','target','duration','verifySeconds'];
  if(Object.keys(a).length!==keys.length||keys.some(key=>!Object.hasOwn(a,key))||!targets.includes(a.target))return 'invalid-suppression-plan';
  if(!Number.isFinite(a.duration)||a.duration<1||a.duration>15)return 'invalid-suppression-duration';
  if(!Number.isFinite(a.verifySeconds)||a.verifySeconds<4||a.verifySeconds>20)return 'invalid-verification-duration';
  return null;
 }
 if(a?.type==='survey'){
  if(Object.keys(a).length!==2||!Array.isArray(a.targets)||a.targets.length<1||a.targets.length>2||a.targets.some(t=>!targets.includes(t))||new Set(a.targets).size!==a.targets.length)return 'invalid-survey-plan';
  return null;
 }
 if(a?.type==='suppress'&&targets.includes(a.target)&&!['tv','stove'].includes(a.target))
  return fixedValidate({...a,target:'tv'});
 if(a?.type!=='moveTo')return fixedValidate(a);
 const matched=typeof a.viewpoint==='string'&&idPattern.exec(a.viewpoint);
 if(Object.keys(a).length!==2||!Object.hasOwn(a,'viewpoint')||!matched||!targets.includes(matched[1]))return 'invalid-candidate-action';
 if(catalog?.candidates&&!catalog.candidates.some(c=>c.id===a.viewpoint))return 'stale-or-unknown-candidate';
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
export function candidateInput(proprioception,packets,history,catalog,{includeCues=false,recentViews=[],group='B',verificationStatus,fixedRgbReference,referenceScreenPresent}={}){
 const boundedHistory=history.slice(-20),safeHistory=boundedHistory.map(h=>({...h,action:PLAN_ACTIONS.includes(h.action.type)?{type:'wait',duration:1}:h.action}));
 const out=fixedInput(proprioception,packets,safeHistory,{includeCues});
 out.history.forEach((h,i)=>{h.action=structuredClone(boundedHistory[i].action);});
 out.protocol=PROTOCOL;out.proprioception.cameraTarget=proprioception.cameraTarget;
 out.map={targets:catalog.targets,normalObservationWindow:12,thermalScale:'relative 0..1; not Celsius',
  candidates:structuredClone(catalog),skills:{type:'geometry-work-envelope',minimumDistance:catalog.limits.workMin,maximumDistance:catalog.limits.workMax},
  cameraControl:'Arrival aims the two onboard cameras at the selected mapped target. Fixed camera remains fixed.'};
 out.recentViews=structuredClone(group==='A'?[]:recentViews);
 out.experimentGroup=group;
 if(group!=='A')out.referenceScreenPresent=Boolean(referenceScreenPresent??fixedRgbReference?.screenPresent);
 if(group!=='A'&&verificationStatus)out.verificationStatus=structuredClone(verificationStatus);
 if(group==='C'&&fixedRgbReference){
  out.fixedRgbReference=structuredClone(fixedRgbReference);
  out.fixedRgbReference.screenPresent=Boolean(fixedRgbReference.screenPresent);
 }
 return out;
}
