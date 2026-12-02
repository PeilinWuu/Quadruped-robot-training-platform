// Fixed ordered numeric contract. Inputs are the same public candidateInput sent to group C.
export const FEATURE_NAMES=['tick','simTime','resources','robotX','robotZ','headingSin','headingCos','cameraTargetTv','cameraTargetStove','busy','done',
 'tvTargetVisible','stoveTargetVisible','tvObserveCount','tvWorkCount','stoveObserveCount','stoveWorkCount','tvBestObservePath','tvBestWorkPath','stoveBestObservePath','stoveBestWorkPath',
 'tvBestObserveVisibility','tvBestWorkVisibility','stoveBestObserveVisibility','stoveBestWorkVisibility','verificationElapsed','normalWindowReached','suppressionCount','spacedPairReady',
 'reasonTargetUnobservable','reasonStillHot','reasonMissingPair','historyCount','historySuppressCount','historySurveyCount','historyMoveCount','historyWaitCount','historyReportCount','historyResourceUsed','lastActionOk',
 'thermalValid','thermalPeak','thermalHotPixels','thermalSignalPixels','thermalPeakDelta','thermalHotDelta','rgbWarmChanges','rgbBlueChanges','rgbWarmDelta','rgbBlueDelta',
 'fixedRgbValid','fixedRgbChangePixels','recentViewCount','recentThermalPeakDelta','recentWarmChangeDelta',
 'screenPresent','tvCanWork','stoveCanWork','lastSurvey','lastMove','lastSuppress','lastWait','lastReport',
 'lastThermalValid','lastThermalPeak','lastThermalHot','lastRgbWarm','lastRgbBlue',
 'referenceScreenPresent','fixedRgbOcclusionAdjusted','warmChangeDelta'];
const clamp=(v,a,b)=>Math.min(b,Math.max(a,Number.isFinite(Number(v))?Number(v):0));
const roundPath=(list,target,role,key)=>list.filter(c=>c.target===target&&c.role===role).sort((a,b)=>a.pathLength-b.pathLength)[0]?.[key]??0;
const count=(h,type)=>h.filter(x=>x.action?.type===type).length;
export function bestCandidate(input,target,role){
 return (input.map?.candidates?.candidates??[]).filter(c=>c.target===target&&c.role===role)
  .sort((a,b)=>a.pathLength-b.pathLength||b.geometricVisibility-a.geometricVisibility||a.id.localeCompare(b.id))[0];
}
export function suppressionReceipts(history){
 return history.filter(row=>['suppress','suppressAndVerify'].includes(row.action?.type))
  .map(row=>({...row,used:row.result?.steps?.filter(s=>s.action.type==='suppress').reduce((n,s)=>n+(s.result?.used??0),0)??row.result?.used??0}))
  .filter(row=>row.used>0);
}
const position = Object.fromEntries(FEATURE_NAMES.map((name,index)=>[name,index]));
const temporal = ['thermalPeakDelta','thermalHotDelta','rgbWarmDelta','rgbBlueDelta','recentViewCount','recentThermalPeakDelta','recentWarmChangeDelta','lastThermalValid','lastThermalPeak','lastThermalHot','lastRgbWarm','lastRgbBlue','referenceScreenPresent','fixedRgbOcclusionAdjusted','warmChangeDelta'];
export const REACTIVE_FEATURES=['robotX','robotZ','headingSin','headingCos','cameraTargetTv','cameraTargetStove',
 'tvTargetVisible','stoveTargetVisible','tvObserveCount','tvWorkCount','stoveObserveCount','stoveWorkCount',
 'tvBestObservePath','tvBestWorkPath','stoveBestObservePath','stoveBestWorkPath','tvBestObserveVisibility',
 'tvBestWorkVisibility','stoveBestObserveVisibility','stoveBestWorkVisibility','thermalValid','thermalPeak',
 'thermalHotPixels','thermalSignalPixels','fixedRgbValid','screenPresent','tvCanWork','stoveCanWork'];
export const REACTIVE_INDICES=REACTIVE_FEATURES.map(name=>position[name]);

export function extractPublicFeatures(input,{previous=null}={}){
 const p=input?.proprioception??{},hist=input?.history??[],cats=input?.map?.candidates?.candidates??[],targets=input?.map?.targets??[];
 const status=input?.verificationStatus??{},byTarget=id=>targets.find(t=>t.id===id)??{};
 const current=input?.publicFrames?.at(-1)??{},surface=current.thermal??null,rgb=current.rgb??{};
 const recent=(input?.publicFrames??[]).filter(frame=>frame.tick<current.tick).slice(-2);
 const last=recent.findLast(frame=>frame.target===current.target && frame.robot?.every((v,i)=>Math.abs(v-current.robot?.[i])<1e-5));
 const lastThermal=last?.thermal,lastRgb=last?.rgb;
 const used=suppressionReceipts(hist).reduce((n,h)=>n+h.used,0),lastType=hist.at(-1)?.action?.type;
 const reason=status.reason??'';const tv=byTarget('tv'),stove=byTarget('stove');
 const v=[clamp(p.tick/2400,0,2),clamp(p.simTime/120,0,2),clamp(p.resources/30,0,2),clamp((p.robot?.[0]??0)/10,-2,2),clamp((p.robot?.[1]??0)/10,-2,2),Math.sin(p.heading??0),Math.cos(p.heading??0),p.cameraTarget==='tv'?1:0,p.cameraTarget==='stove'?1:0,p.busy?1:0,p.done?1:0,
  tv.currentGeometricVisibility??0,stove.currentGeometricVisibility??0,tv.observationCandidates??0,tv.workCandidates??0,stove.observationCandidates??0,stove.workCandidates??0,
  roundPath(cats,'tv','observe','pathLength'),roundPath(cats,'tv','work','pathLength'),roundPath(cats,'stove','observe','pathLength'),roundPath(cats,'stove','work','pathLength'),roundPath(cats,'tv','observe','geometricVisibility'),roundPath(cats,'tv','work','geometricVisibility'),roundPath(cats,'stove','observe','geometricVisibility'),roundPath(cats,'stove','work','geometricVisibility'),
  clamp((status.elapsedSimSeconds??p.simTime??0)/120,0,2),status.normalWindowReached?1:0,clamp((status.suppressionCount??0)/8,0,2),status.spacedCoolOrNormalPairReady?1:0,reason==='target-surface-not-observable'?1:0,reason==='current-surface-still-hot'?1:0,reason==='missing-spaced-observations'?1:0,
  clamp(hist.length/20,0,1),(count(hist,'suppressAndVerify')+count(hist,'suppress'))/8,count(hist,'survey')/8,count(hist,'moveTo')/8,count(hist,'wait')/8,count(hist,'report')/8,clamp(used/18,0,1),hist.at(-1)?.result?.ok===true?1:0,
  surface?1:0,clamp(surface?.peakRelative,0,1),clamp((surface?.hotPixels??0)/10000,0,1),clamp((surface?.signalPixels??0)/10000,0,1),0,0,
  clamp(rgb.warmChangePixels/4000,0,1),clamp(rgb.blueChangePixels/1000,0,1),0,0,current.rgb?1:0,clamp(((rgb.warmChangePixels??0)+(rgb.blueChangePixels??0))/5000,0,1),recent.length/2,
  surface&&lastThermal?clamp(surface.peakRelative-lastThermal.peakRelative,-1,1):0,current.rgb&&lastRgb?clamp((rgb.warmChangePixels-lastRgb.warmChangePixels)/4000,-1,1):0,
  input.map?.candidates?.screenPresent?1:0,input.canWork?.tv?1:0,input.canWork?.stove?1:0,
  lastType==='survey'?1:0,lastType==='moveTo'?1:0,['suppress','suppressAndVerify'].includes(lastType)?1:0,lastType==='wait'?1:0,lastType==='report'?1:0,
  lastThermal?1:0,clamp(lastThermal?.peakRelative,0,1),clamp((lastThermal?.hotPixels??0)/10000,0,1),clamp((lastRgb?.warmChangePixels??0)/4000,0,1),clamp((lastRgb?.blueChangePixels??0)/1000,0,1),
  input.referenceScreenPresent?1:0,status.fixedRgbOcclusionAdjusted?1:0,clamp((rgb.warmChangeDelta??0)/1000,0,1)];
 if(v.length!==FEATURE_NAMES.length)throw Error(`feature contract mismatch: ${v.length} != ${FEATURE_NAMES.length}`);
 const old=previous?.vector;
 if(old?.length===v.length){
  for(const [delta,feature,valid] of [['thermalPeakDelta','thermalPeak','thermalValid'],['thermalHotDelta','thermalHotPixels','thermalValid'],['rgbWarmDelta','rgbWarmChanges','fixedRgbValid'],['rgbBlueDelta','rgbBlueChanges','fixedRgbValid']]){
   if(v[position[valid]]&&old[position[valid]])v[position[delta]]=clamp(v[position[feature]]-old[position[feature]],-1,1);
  }
 }
 return v.map(x=>Number.isFinite(x)?x:0);
}
export function removeTemporalFeatures(vector){
 const out=[...vector];
 for(const name of temporal)out[position[name]]=0;
 return out;
}
export function extractReactiveFeatures(vector){
 if(!Array.isArray(vector)||vector.length!==FEATURE_NAMES.length)throw Error('reactive policy feature contract mismatch');
 return REACTIVE_INDICES.map(index=>Number(vector[index])||0);
}
export function extractYoloFeatures(records=[]){
 const out=[];
 for(const sensor of ['fixed-rgb','robot-rgb']){
  const r=records.find(x=>x.sensorId===sensor),regions=r?.regions??[];
  let total=0,largest=0,max=0,cx=0,cy=0;
  for(const item of regions){
   max=Math.max(max,item.confidence??0);
   const poly=item.polygon??[];
   if(poly.length<3)continue;
   let twiceArea=0,xSum=0,ySum=0;
   for(let i=0;i<poly.length;i++){
    const [x,y]=poly[i],[u,v]=poly[(i+1)%poly.length],cross=x*v-u*y;
    twiceArea+=cross;
    xSum+=(x+u)*cross;
    ySum+=(y+v)*cross;
   }
   const area=Math.abs(twiceArea)*.5/Math.max(1,r.width*r.height);
   total+=area;
   if(area>largest){largest=area;cx=clamp(xSum/(3*twiceArea*r.width),0,1);cy=clamp(ySum/(3*twiceArea*r.height),0,1);}
  }
  out.push(Math.min(regions.length,20)/20,clamp(max,0,1),Math.min(total,1),cx,cy);
 }
 return out;
}
export function maskAndDecodeAction(index,input){
 const p=input?.proprioception??{},first=(target,role)=>bestCandidate(input,target,role);
 if(index===0||index===1){
  const target=index===0?'tv':'stove';
  return first(target,'observe')?{type:'survey',targets:[target]}:null;
 }
 if(index===2||index===3){
  const target=index===2?'tv':'stove',candidate=first(target,'observe')??first(target,'work');
  return candidate?{type:'moveTo',viewpoint:candidate.id}:null;
 }
 if(index===4||index===5){
  const target=index===4?'tv':'stove',duration=Math.min(5,Math.floor((p.resources??0)+1e-8));
  return first(target,'work')&&duration>=1?{type:'suppressAndVerify',target,duration,verifySeconds:10}:null;
 }
 if(index===6||index===7)return {type:'wait',duration:index===6?6:12};
 if(index>=8&&index<=10)return {type:'report',conclusion:['normal','controlled','unresolved'][index-8]};
 if(index===11)return ['tv','stove'].every(target=>first(target,'observe'))?{type:'survey',targets:['tv','stove']}:null;
 throw Error('unknown action index');
}
export function actionIndex(action,input){
 for(let i=0;i<12;i++){
  const decoded=maskAndDecodeAction(i,input);
  if(decoded&&JSON.stringify(decoded)===JSON.stringify(action))return i;
 }
 return null;
}
export function legalMask(input){
 return Array.from({length:12},(_,i)=>Boolean(maskAndDecodeAction(i,input)));
}
export const FEATURE_SCHEMA={version:'public-fire-policy-features-v3',names:FEATURE_NAMES,temporal,reactive:REACTIVE_FEATURES,provenance:'proprioception, candidate catalog, verificationStatus, public image pixel cues, public action receipts, and optional local YOLO summaries only'};
