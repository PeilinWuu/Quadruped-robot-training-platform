export const POLICY_ACTIONS=['survey:tv','survey:stove','moveTo:tv','moveTo:stove','suppressAndVerify:tv','suppressAndVerify:stove','wait:6','wait:12','report:normal','report:controlled','report:unresolved','survey:tv+stove'];
export function selectLegalPrediction(result,input,decode,{actions=POLICY_ACTIONS,unresolved=10}={}){
 const raw=result.probabilities;if(!Array.isArray(raw)||raw.length!==actions.length||raw.some(p=>!Number.isFinite(p)||p<0))throw Error('invalid local policy logits');
 const legal=raw.map((_,i)=>decode(i,input));let probabilities=raw.map((p,i)=>legal[i]?p:0),sum=probabilities.reduce((a,b)=>a+b,0);
 if(!(sum>0)){if(!legal[unresolved])throw Error('unresolved action was masked');probabilities=raw.map((_,i)=>i===unresolved?1:0);sum=1;}
 probabilities=probabilities.map(p=>p/sum);const sorted=probabilities.map((probability,index)=>({probability,index})).sort((a,b)=>b.probability-a.probability),top=sorted[0],second=sorted[1],entropy=-probabilities.reduce((s,p)=>s+(p?p*Math.log(p):0),0)/Math.log(probabilities.length);
 return {action:legal[top.index],actionIndex:top.index,rawActionIndex:raw.indexOf(Math.max(...raw)),confidence:top.probability,margin:top.probability-(second?.probability??0),entropy,probabilities,inferenceMs:result.inferenceMs,device:result.device,variant:result.variant};
}

export const GC_MODES=Object.freeze({
 GC_all:'gc_gru_all',GC_tv_only:'gc_gru_tv_only',GC_stove_only:'gc_gru_stove_only',
 GC_yolo_all:'gc_gru_yolo_all',GC_tv_slots:'gc_reference_tv_slots',
});
export const TV_SLOT_ACTIONS=Object.freeze([0,2,4,6,7,8,9,10]);
export function gcDirectiveMasksAction(index,directive){return directive==='delegate_suppress'&&(index===4||index===5);}
export const LOCAL_MODES=Object.freeze({L_reactive:'mlp_reactive',L_mlp:'mlp_ledger',L_gru:'gru_pixel',L_yolo:'gru_pixel_yolo',H_hybrid:'gru_pixel_yolo',...GC_MODES});
export function hybridEscalationReason(selected,metadata,input,{used=0,maxCalls=2,escalatedTargets=[]}={}){
 if(used>=maxCalls)return null;
 if(!Number.isFinite(metadata?.hybridThreshold)||!Number.isFinite(metadata?.hybridMarginThreshold))
  throw Error('Hybrid requires validation-frozen confidence and margin thresholds');
 if(selected.confidence<metadata.hybridThreshold)return 'low-confidence';
 if(selected.margin<metadata.hybridMarginThreshold)return 'low-margin';
 const status=input?.verificationStatus??{},history=input?.history??[],frame=input?.publicFrames?.at(-1);
 const receipts=history.filter(row=>['suppress','suppressAndVerify'].includes(row.action?.type)&&
  ((row.result?.used??0)>0||(row.result?.steps??[]).some(step=>step.action?.type==='suppress'&&(step.result?.used??0)>0)));
 const target=receipts.at(-1)?.action?.target;
 if(!target||escalatedTargets.includes(target))return null;
 const thermalActive=frame?.thermal?.hotPixels>0;
 const rgbWarm=frame?.rgb?.warmChangePixels>(target==='stove'?150:550)&&!status.fixedRgbOcclusionAdjusted;
 const modalityConflict=frame?.valid&&input?.fixedRgbTarget===target&&frame.target===target&&frame.visibility>=.222&&
  Number.isFinite(frame.thermal?.hotPixels)&&Number.isFinite(frame.rgb?.warmChangePixels)&&thermalActive!==rgbWarm;
 if(modalityConflict)return 'public-cross-modal-conflict';
 const consecutive=receipts.slice(-2);
 const stalled=consecutive.length===2&&consecutive.every(row=>row.action?.target===target)&&!status.spacedCoolOrNormalPairReady;
 if(stalled)return 'repeated-suppression-without-verification';
 return null;
}
export async function choosePolicyReply(mode,selected,metadata,input,upgrade,{used=0,maxCalls=2,escalatedTargets=[]}={}){
 if(mode!=='H_hybrid')return {upgraded:false,remote:null,reason:null};
 const reason=hybridEscalationReason(selected,metadata,input,{used,maxCalls,escalatedTargets});
 if(!reason)return {upgraded:false,remote:null,reason:null};
 return {upgraded:true,remote:await upgrade(),reason};
}
