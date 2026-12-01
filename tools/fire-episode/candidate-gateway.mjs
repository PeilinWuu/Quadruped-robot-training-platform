// Isolated application gateway; credential transport and audit helpers inherit V2 unchanged.
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ModelGateway,sanitizeInput,requestBody,hash} from './model-gateway.mjs';
import {candidateInput,validateAction,PROTOCOL} from './candidate-protocol.mjs';
import {generateCandidates} from './candidate-planner.mjs';
const assert=(v,message)=>{if(!v)throw Error(message);};
export function parseCandidateAction(body,catalog){
 const choice=body.choices?.[0];assert(choice?.finish_reason==='stop'&&!choice.message?.refusal,'incomplete or refused response');
 const text=choice.message?.content;assert(typeof text==='string'&&text.length<12000,'missing action text');
 let action;try{action=JSON.parse(text);}catch{throw Error('invalid action JSON');}
 const invalid=validateAction(action,catalog);assert(!invalid,invalid);return action;
}
export class CandidateGateway extends ModelGateway{
 constructor({nav,geometry,...options}={}){
  super({...options,prompt:options.prompt??readFileSync(new URL('./candidate-prompt.txt',import.meta.url),'utf8')});this.nav=nav;this.geometry=geometry;
 }
 cleanInput(raw){
  assert(raw?.protocol===PROTOCOL,'candidate protocol required');
  assert(Array.isArray(raw.history)&&raw.history.length<=20,'invalid history');
  for(const h of raw.history)assert(!validateAction(h.action),'invalid candidate action history');
  // Reuse the frozen packet/state/receipt validator, then restore validated dynamic action IDs.
  const frozenHistory=raw.history.map(h=>({...h,action:h.action.type==='moveTo'?{type:'moveTo',viewpoint:'inspect'}:h.action.type==='survey'?{type:'wait',duration:1}:h.action}));
  const safe=sanitizeInput({...raw,history:frozenHistory});
  safe.history.forEach((h,i)=>{h.action=structuredClone(raw.history[i].action);});
  const present=raw.map?.candidates?.screenPresent;
  assert(typeof present==='boolean','mapped occluder state required');
  assert(['tv','stove'].includes(raw.proprioception.cameraTarget),'invalid camera target');
  const catalog=generateCandidates(this.nav,this.geometry,{robot:safe.proprioception.robot,tick:safe.proprioception.tick,screenPresent:present});
  assert(JSON.stringify(raw.map.candidates)===JSON.stringify(catalog),'candidate snapshot mismatch');
  const views=raw.recentViews??[];assert(Array.isArray(views)&&views.length<=2,'invalid recent view history');
  let previousTick=-1;
  const recentViews=views.map(view=>{
   assert(view&&Number.isInteger(view.tick)&&view.tick>previousTick&&view.tick<safe.proprioception.tick&&safe.proprioception.tick-view.tick<=1200,'invalid recent view time');previousTick=view.tick;
   assert(Array.isArray(view.packets)&&view.packets.length===3&&view.packets.every(p=>p.tick===view.tick),'invalid recent view packets');
   const checked=sanitizeInput({...raw,packets:view.packets,history:frozenHistory});
   return {tick:view.tick,simTime:view.tick*.05,packets:checked.packets};
  });
  return candidateInput({...safe.proprioception,cameraTarget:raw.proprioception.cameraTarget},safe.packets,safe.history,catalog,{recentViews});
 }
 inspect(raw){
  const input=this.cleanInput(raw),request=requestBody(input,this.config,this.prompt);
  return this.inspectRequest(input,request);
 }
 parseAction(body,input){return parseCandidateAction(body,input.map.candidates);}
 async decide(raw){
  assert(!this.active,'model request already in progress');assert(this.calls<this.config.maxCallsPerServerSession,'model session request budget exhausted');
  const input=this.cleanInput(raw),request=requestBody(input,this.config,this.prompt),requestJson=JSON.stringify(request);
  const key=this.credential(),callId=randomUUID();this.active=true;this.calls++;const started=Date.now();
  const trace={schema:'fire-model-call-v1',callId,startedAt:new Date(started).toISOString(),...this.info(),requestSha256:hash(requestJson),requestParameters:{reasoning_effort:request.reasoning_effort,max_completion_tokens:request.max_completion_tokens,response_format:request.response_format,store:false},input:structuredClone(input)};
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
  return {ok:trace.ok,callId,action,latencyMs:trace.latencyMs,usage:trace.usage??null,responseModel:trace.responseModel??null,error:trace.error??null,promptSha256:this.promptSha256,configSha256:this.configSha256,inspection:this.inspectRequest(input,request),outputText};
 }
}
