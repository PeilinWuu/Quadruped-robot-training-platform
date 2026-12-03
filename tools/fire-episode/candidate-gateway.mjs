// Isolated application gateway; credential transport and audit helpers inherit V2 unchanged.
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {PNG} from 'pngjs';
import {ModelGateway,sanitizeInput,requestBody,hash} from './model-gateway.mjs';
import {candidateInput,validateAction,PROTOCOL,EXPERIMENT_GROUPS,PLAN_ACTIONS} from './candidate-protocol.mjs';
import {generateCandidates} from './candidate-planner.mjs';
import {thermalPixels,fixedRgbChanges} from './candidate-executor.mjs';
const assert=(v,message)=>{if(!v)throw Error(message);};
const atomicPrompt=readFileSync(new URL('./candidate-atomic-prompt.txt',import.meta.url),'utf8');
const thermalSummaryPrompt='surfaceThermalPixels summarizes the whole relative-heat image. A nearly uniform dark frame is compatible with both cold and occlusion. Compare thermal statistics only at comparable viewpoints. fixedRgbChangePixels counts changed warm and blue pixels relative to the first fixed RGB image in the same room, over the same image region. Compare the counts over time as an appearance cue, alongside the images and visibility.';
const pngPixels=packet=>PNG.sync.read(Buffer.from(packet.image.slice(22),'base64')).data;
function summarizeThermal(packets,recentViews){
 const summarize=group=>{
  const packet=group.find(p=>p.sensorId==='robot-thermal');
  if(!packet.valid)return {tick:packet.tick,valid:false};
  return {tick:packet.tick,valid:true,...thermalPixels(pngPixels(packet))};
 };
 return {current:summarize(packets),history:recentViews.map(v=>summarize(v.packets))};
}
const verificationReasons=new Set(['public-evidence-confirmed','current-sensors-unavailable','normal-window-incomplete',
 'current-rgb-anomaly','normal-burner-evidence-unavailable','target-surface-not-observable','current-surface-still-hot',
 'missing-spaced-observations','surface-warming']);
function cleanVerificationStatus(raw,p,currentTick,{screenPresent,referenceScreenPresent}){
 const {suppressionCount,observationTick,spacedCoolOrNormalPairReady,reason,observationTicks}=raw;
 assert(Number.isInteger(suppressionCount)&&suppressionCount>=0&&suppressionCount<=p.tick&&observationTick===currentTick&&
  typeof spacedCoolOrNormalPairReady==='boolean'&&verificationReasons.has(reason)&&
  raw.screenPresent===screenPresent&&raw.referenceScreenPresent===referenceScreenPresent&&
  typeof raw.fixedRgbOcclusionAdjusted==='boolean'&&
  (!raw.fixedRgbOcclusionAdjusted||referenceScreenPresent===true&&screenPresent===false&&spacedCoolOrNormalPairReady)&&
  spacedCoolOrNormalPairReady===(reason==='public-evidence-confirmed'),'invalid public verification status');
 const status={elapsedSimSeconds:p.simTime,normalWindowReached:p.tick>=240,observationTick,suppressionCount,
  conclusion:suppressionCount?'controlled':'normal',spacedCoolOrNormalPairReady,reason,
  screenPresent,referenceScreenPresent,fixedRgbOcclusionAdjusted:raw.fixedRgbOcclusionAdjusted};
 if(spacedCoolOrNormalPairReady){
  assert(Array.isArray(observationTicks)&&observationTicks.length===2&&observationTicks.every(tick=>Number.isInteger(tick)&&tick>=0)&&
   observationTicks[1]===observationTick&&observationTick-observationTicks[0]>=40&&observationTick-observationTicks[0]<=200&&
   (status.conclusion==='controlled'||observationTick>=240),'invalid public verification pair');
  status.observationTicks=[...observationTicks];
 }
 return status;
}
export function parseCandidateAction(body,catalog,group){
 const choice=body.choices?.[0];assert(choice?.finish_reason==='stop'&&!choice.message?.refusal,'incomplete or refused response');
 const text=choice.message?.content;assert(typeof text==='string'&&text.length<12000,'missing action text');
 let action;try{action=JSON.parse(text);}catch{throw Error('invalid action JSON');}
 const invalid=validateAction(action,catalog,group);assert(!invalid,invalid);return action;
}
export class CandidateGateway extends ModelGateway{
 constructor({nav,geometry,...options}={}){
  super({...options,prompt:options.prompt??readFileSync(new URL('./candidate-prompt.txt',import.meta.url),'utf8')});this.nav=nav;this.geometry=geometry;
 }
 cleanInput(raw){
  assert(raw?.protocol===PROTOCOL,'candidate protocol required');
  const group=raw.experimentGroup??'B';
  assert(EXPERIMENT_GROUPS.includes(group),'invalid candidate experiment group');
  assert(Array.isArray(raw.history)&&raw.history.length<=20,'invalid history');
  const targets={targets:Object.keys(this.geometry.targets).map(id=>({id}))};
  for(const h of raw.history)assert(!validateAction(h.action,targets,group),'invalid candidate action history');
  // Reuse the frozen packet/state/receipt validator, then restore validated dynamic action IDs.
  const frozenHistory=raw.history.map(h=>({...h,action:h.action.type==='moveTo'?{type:'moveTo',viewpoint:'inspect'}:PLAN_ACTIONS.includes(h.action.type)?{type:'wait',duration:1}:h.action.type==='suppress'?{...h.action,target:'tv'}:h.action}));
  const safe=sanitizeInput({...raw,history:frozenHistory});
  safe.history.forEach((h,i)=>{h.action=structuredClone(raw.history[i].action);});
  const present=raw.map?.candidates?.screenPresent;
  assert(typeof present==='boolean','mapped occluder state required');
  assert(Object.hasOwn(this.geometry.targets,raw.proprioception.cameraTarget),'invalid camera target');
  const catalog=generateCandidates(this.nav,this.geometry,{robot:safe.proprioception.robot,tick:safe.proprioception.tick,screenPresent:present});
  assert(JSON.stringify(raw.map.candidates)===JSON.stringify(catalog),'candidate snapshot mismatch');
  const views=raw.recentViews??[];assert(Array.isArray(views)&&views.length<=2,'invalid recent view history');
  assert(group!=='A'||!views.length,'atomic baseline has no recent views');
  let previousTick=-1;
  const recentViews=views.map(view=>{
   assert(view&&Number.isInteger(view.tick)&&view.tick>previousTick&&view.tick<safe.proprioception.tick&&safe.proprioception.tick-view.tick<=1200,'invalid recent view time');previousTick=view.tick;
   assert(Array.isArray(view.packets)&&view.packets.length===3&&view.packets.every(p=>p.tick===view.tick),'invalid recent view packets');
   const checked=sanitizeInput({...raw,packets:view.packets,history:frozenHistory});
   assert(view.screenPresent===undefined||view.screenPresent===null||typeof view.screenPresent==='boolean','invalid historical screen visibility');
   return {tick:view.tick,simTime:view.tick*.05,screenPresent:view.screenPresent??null,packets:checked.packets};
  });
  const referenceScreenPresent=group==='A'?undefined:raw.referenceScreenPresent;
  assert(group==='A'||typeof referenceScreenPresent==='boolean','public initial screen visibility required');
  const screenPresent=group==='A'?undefined:catalog.screenPresent;
  const verificationStatus=group!=='A'&&raw.verificationStatus!=null?
   cleanVerificationStatus(raw.verificationStatus,safe.proprioception,safe.packets[0].tick,{screenPresent,referenceScreenPresent}):undefined;
  const input=candidateInput({...safe.proprioception,cameraTarget:raw.proprioception.cameraTarget},safe.packets,safe.history,catalog,{recentViews,group,verificationStatus});
  if(group!=='A')input.referenceScreenPresent=referenceScreenPresent;
  if(group==='C'){
   input.surfaceThermalPixels=summarizeThermal(safe.packets,recentViews);
   const reference=raw.fixedRgbReference;
   if(reference){
    assert(reference.sensorId==='fixed-rgb'&&reference.valid===true&&reference.tick===0&&reference.simTime===0&&typeof reference.screenPresent==='boolean'&&
     typeof reference.image==='string'&&reference.image.length<6*1024*1024&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(reference.image),
    'invalid initial fixed RGB packet');
    assert(reference.screenPresent===referenceScreenPresent,'initial public screen metadata mismatch');
    // The reference is a local transport input and never becomes an extra provider attachment.
    const bytes=Buffer.from(reference.image.slice(22),'base64');
    assert(bytes.length>24&&bytes.readUInt32BE(16)===960&&bytes.readUInt32BE(20)===540,'invalid initial fixed RGB dimensions');
    const baseline=PNG.sync.read(bytes).data;
    let previousWarmChangePixels=null;
    const summarize=([packet],capturedScreenPresent)=>{
     if(!packet.valid||JSON.stringify(packet.pose)!==JSON.stringify(reference.pose))return {tick:packet.tick,valid:false};
     const changes=fixedRgbChanges(pngPixels(packet),baseline),warmChangeDelta=previousWarmChangePixels===null?null:Math.abs(changes.warmChangePixels-previousWarmChangePixels);
     previousWarmChangePixels=changes.warmChangePixels;
     return {tick:packet.tick,valid:true,screenPresent:capturedScreenPresent,...changes,warmChangeDelta,
      intervalWarmChangePixels:null};
    };
    input.fixedRgbChangePixels={referenceTick:0,referenceSha256:hash(bytes),referenceScreenPresent:reference.screenPresent,
     current:summarize(safe.packets,screenPresent),history:recentViews.map(v=>summarize(v.packets,v.screenPresent))};
   }
  }
  return input;
 }
 promptFor(group){return group==='A'?atomicPrompt:group==='C'?this.prompt+'\n'+thermalSummaryPrompt:this.prompt;}
 info(group){return {...super.info(),promptSha256:hash(this.promptFor(group))};}
 buildRequest({experimentGroup,...input}){
  return requestBody(input,this.config,this.promptFor(experimentGroup),{historyDetail:['B','C'].includes(experimentGroup)?'low':'high'});
 }
 inspect(raw){
  const input=this.cleanInput(raw),request=this.buildRequest(input);
  return this.inspectRequest(input,request);
 }
 parseAction(body,input){return parseCandidateAction(body,input.map.candidates,input.experimentGroup);}
 async decide(raw){
  assert(!this.active,'model request already in progress');assert(this.calls<this.config.maxCallsPerServerSession,'model session request budget exhausted');
  const input=this.cleanInput(raw),request=this.buildRequest(input),requestJson=JSON.stringify(request);
  const key=this.credential(),callId=randomUUID();this.active=true;this.calls++;const started=Date.now();
  const trace={schema:'fire-model-call-v1',callId,startedAt:new Date(started).toISOString(),...this.info(input.experimentGroup),requestSha256:hash(requestJson),requestParameters:{reasoning_effort:request.reasoning_effort,max_completion_tokens:request.max_completion_tokens,response_format:request.response_format,store:false},input:structuredClone(input)};
  const inspection=this.inspectRequest(input,request);
  trace.attachments=inspection.attachments;
  for(const group of [trace.input,...(trace.input.recentViews??[])])for(const p of group.packets)if(p.valid){const bytes=Buffer.from(p.image.slice(22),'base64');p.image={sha256:hash(bytes),bytes:bytes.length};}
  let action=null,outputText=null;
  try{
   const response=await this.fetchImpl(this.endpoint,{method:'POST',headers:{'Authorization':`Bearer ${key}`,'Content-Type':'application/json'},body:requestJson,redirect:'error',signal:AbortSignal.timeout(this.config.timeoutMs)});
   trace.httpStatus=response.status;const rawResponse=await response.text();trace.responseText=this.redact(rawResponse).slice(0,128000);
   if(!response.ok){
    let type;try{const {error}=JSON.parse(rawResponse);type=error?.type??error?.code;}catch{}
    throw Error(type==='model_not_found'?`服务商当前账户无法使用模型 ${this.config.model}（HTTP ${response.status}，model_not_found）`:`provider HTTP ${response.status}`);
   }
   let body;try{body=JSON.parse(rawResponse);}catch{throw Error('provider returned non-JSON response');}
   const content=body.choices?.[0]?.message?.content;outputText=typeof content==='string'?this.redact(content).slice(0,12000):null;
   trace.responseModel=body.model??null;trace.usage=body.usage??null;trace.providerRequestId=response.headers.get('x-request-id')??body.id??null;
   action=this.parseAction(body,input);trace.action=action;trace.ok=true;
  }catch(e){trace.ok=false;trace.error=this.redact(e.name==='TimeoutError'?'model request timeout':e.message);}
  finally{trace.latencyMs=Date.now()-started;this.active=false;mkdirSync(this.traceDirectory,{recursive:true});writeFileSync(join(this.traceDirectory,callId+'.json'),JSON.stringify(trace,null,2));}
  return {ok:trace.ok,callId,action,latencyMs:trace.latencyMs,usage:trace.usage??null,responseModel:trace.responseModel??null,error:trace.error??null,promptSha256:trace.promptSha256,configSha256:this.configSha256,inspection,outputText};
 }
}
