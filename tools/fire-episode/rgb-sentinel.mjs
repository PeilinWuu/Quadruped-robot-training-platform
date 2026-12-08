
export const COMMANDER_LIMIT=2;
export const RGB_SENTINEL_DEFAULTS = Object.freeze({threshold:550,intervalSeconds:2,windowSeconds:12,region:'full-frame'});
export function reviewDelegatedSuppression({latestFrame,target,fixedEvidenceTarget,commanderCalls}){
 if(latestFrame?.valid!==true||latestFrame.target!==target||!(latestFrame.visibility>=.222)||
  latestFrame.thermal?.hotPixels!==0||latestFrame.thermal.valid===false) return {kind:'proceed'};
 if(fixedEvidenceTarget===target){
  const warm=latestFrame.rgb?.warmChangePixels;
  if(!Number.isFinite(warm)||warm<0||warm>(target==='stove'?150:550)) return {kind:'proceed'};
 }
 return commanderCalls<COMMANDER_LIMIT
  ?{kind:'retriage',reason:'delegate-suppress-cold-target-retriage'}
  :{kind:'unresolved',stopReason:'delegate-suppress-cold-target-conflict'};
}
export function normalDirectiveRecovery({reason,commanderCalls,retryWaits}){
 if(reason==='report-current-rgb-anomaly'){
  return commanderCalls<COMMANDER_LIMIT?{kind:'retriage'}:{kind:'unresolved',stopReason:'commander-normal-conflict-with-rgb-anomaly'};
 }
 if(retryWaits<2)return {kind:'wait',duration:6};
 return {kind:'unresolved',stopReason:`normal-directive-retry-limit:${reason}`};
}
export function createRgbSentinel({threshold=RGB_SENTINEL_DEFAULTS.threshold,windowSeconds=RGB_SENTINEL_DEFAULTS.windowSeconds,region=RGB_SENTINEL_DEFAULTS.region}={}){
 if(!Number.isFinite(threshold)||threshold<1||!Number.isFinite(windowSeconds)||windowSeconds<2||region!=='full-frame')
  throw Error('invalid fixed RGB sentinel limits');
 let referenceScreenPresent=null,lastTick=-1,trigger=null;
 return Object.freeze({
  observe({tick,screenPresent,warmChangePixels}){
   if(!Number.isInteger(tick)||tick<0||tick<lastTick||typeof screenPresent!=='boolean'||
    !Number.isFinite(warmChangePixels)||warmChangePixels<0)throw Error('invalid public fixed RGB sentinel sample');
   if(tick===lastTick)return trigger?{...trigger}:null;
   lastTick=tick;
   if(referenceScreenPresent===null){referenceScreenPresent=screenPresent;return null;}
   if(!trigger&&tick*.05<windowSeconds&&referenceScreenPresent!==true&&warmChangePixels>threshold)
    trigger={reason:'fixed-rgb-anomaly',triggerTick:tick,triggerSimTime:tick*.05,
     savedSeconds:Number((windowSeconds-tick*.05).toFixed(3)),warmChangePixels,threshold,region};
   if(!trigger&&tick*.05>=windowSeconds)
    trigger={reason:'normal-window-elapsed',triggerTick:tick,triggerSimTime:tick*.05,
     savedSeconds:0,warmChangePixels,threshold,region};
   return trigger?{...trigger}:null;
  },
  snapshot(){return {referenceScreenPresent,lastTick,trigger:trigger?{...trigger}:null};},
 });
}
