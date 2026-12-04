import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {policyInput,validateAction,SENSOR_IDS} from './protocol.mjs';
const directory=fileURLToPath(new URL('.',import.meta.url));
const root=fileURLToPath(new URL('../../',import.meta.url));
export const hash=value=>createHash('sha256').update(value).digest('hex');
const finite=(v)=>typeof v==='number'&&Number.isFinite(v);
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
const assert=(condition,message)=>{if(!condition)throw Error(message);};
export function sanitizeInput(raw){
 assert(raw&&Array.isArray(raw.packets)&&raw.packets.length===3,'three sensor packets required');
 assert(JSON.stringify(raw.packets.map(p=>p.sensorId))===JSON.stringify(SENSOR_IDS),'invalid sensor order');
 const p=raw.proprioception;
 assert(p&&Number.isInteger(p.tick)&&p.tick>=0&&p.simTime===p.tick*.05&&vector(p.robot,2)&&finite(p.heading)&&finite(p.resources),'invalid robot state');
 assert(typeof p.busy==='boolean'&&typeof p.done==='boolean'&&!p.done,'decision requires active world');
 const receipt=r=>{if(!r)return null;assert(typeof r.ok==='boolean'&&typeof r.reason==='string'&&r.reason.length<=80,'invalid receipt');return {ok:r.ok,reason:r.reason,action:String(r.action).slice(0,20),...(finite(r.used)?{used:r.used}:{})};};
 const packets=raw.packets.map(o=>{
  assert(Number.isInteger(o.tick)&&o.tick>=0&&o.tick<=p.tick&&o.simTime===o.tick*.05,'invalid packet time');
  assert(typeof o.valid==='boolean','invalid packet validity');
  const base={sensorId:o.sensorId,tick:o.tick,simTime:o.simTime,valid:o.valid};
  if(!o.valid)return {...base,unavailableReason:'sensor-unavailable',image:null};
  assert(o.width===960&&o.height===540&&vector(o.pose?.position,3)&&vector(o.pose?.target,3),'invalid camera');
  assert(vector(o.projectionMatrix,16)&&vector(o.viewMatrix,16)&&[o.fov,o.near,o.far].every(finite),'invalid camera matrix');
  assert(typeof o.image==='string'&&o.image.length<6*1024*1024&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(o.image),'inline PNG required');
  const bytes=Buffer.from(o.image.slice(22),'base64');
  assert(bytes.length>24&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.readUInt32BE(16)===960&&bytes.readUInt32BE(20)===540,'invalid PNG dimensions');
  return {...base,width:960,height:540,pose:{position:o.pose.position,target:o.pose.target},fov:o.fov,near:o.near,far:o.far,projectionMatrix:o.projectionMatrix,viewMatrix:o.viewMatrix,image:o.image,model:o.sensorId==='robot-thermal'?'geometry-surface-relative-heat-v1':'playcanvas-rgb-v1'};
 });
 assert(new Set(packets.map(p=>p.tick)).size===1,'unsynchronized packets');
 assert(Array.isArray(raw.history)&&raw.history.length<=20,'invalid history');
 const history=raw.history.map(h=>{assert(Number.isInteger(h.tick)&&h.tick>=0&&h.tick<=p.tick&&!validateAction(h.action),'invalid public action history');return {tick:h.tick,action:h.action,result:receipt(h.result)};});
 return policyInput({...p,lastAction:receipt(p.lastAction)},packets,history);
}
export function requestBody(input,config,prompt,{historyDetail='high'}={}){
 const metadata=structuredClone(input),images=[];
 const register=(p,group='current')=>{if(p.valid){images.push({sensorId:p.sensorId,tick:p.tick,group,image:p.image});p.image={attachment:images.length-1};}};
 for(const p of metadata.packets)register(p);
 for(const view of metadata.recentViews??[])for(const p of view.packets)register(p,`history-${view.tick}`);
 const content=[{type:'text',text:JSON.stringify(metadata)}];
 for(const p of images)content.push({type:'text',text:`Attachment: ${p.group} · ${p.sensorId}; capture tick ${p.tick}`},{type:'image_url',image_url:{url:p.image,detail:p.group==='current'?'high':historyDetail}});
 return {model:config.model,messages:[{role:'system',content:prompt},{role:'user',content}],stream:false,
  ...(config.omitStore===true?{}:{store:false}),
  ...(config.reasoningEffort==null?{}:{reasoning_effort:config.reasoningEffort}),
  ...(config.maxTokens==null?{max_completion_tokens:config.maxCompletionTokens}:{max_tokens:config.maxTokens}),
  ...(config.enableThinking===false?{enable_thinking:false}:{}),
  ...(Number.isFinite(config.temperature)?{temperature:config.temperature}:{}),
  response_format:{type:'json_object'}};
}
export function requestParameters(request){
 const fields=['reasoning_effort','max_completion_tokens','max_tokens','enable_thinking','temperature','response_format','stream','store'];
 return Object.fromEntries(fields.filter(field=>Object.hasOwn(request,field)).map(field=>[field,request[field]]));
}
export function parseAction(body){
 const choice=body.choices?.[0];assert(choice&&choice.finish_reason==='stop','incomplete model response');
 assert(!choice.message?.refusal,'model refusal');
 const text=choice.message?.content;assert(typeof text==='string'&&text.length<12000,'missing action text');
 let action;try{action=JSON.parse(text);}catch{throw Error('invalid action JSON');}
 const invalid=validateAction(action);assert(!invalid,invalid);return action;
}
export class ModelGateway{
 constructor({config,prompt,apiKey,fetchImpl=fetch,traceDirectory}={}){
  this.config=config??JSON.parse(readFileSync(join(directory,'model-config.json'),'utf8'));
  this.prompt=prompt??readFileSync(join(directory,'model-prompt.txt'),'utf8');this.promptSha256=hash(this.prompt);this.configSha256=hash(JSON.stringify(this.config));
  const url=new URL(this.config.baseUrl);assert(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash,'HTTPS base URL required');
  if(this.config.credentialProvider==='dashscope')assert(url.origin==='https://dashscope.aliyuncs.com'&&
   url.pathname.replace(/\/$/,'')==='/compatible-mode/v1','DashScope credential destination mismatch');
  this.endpoint=url.href.replace(/\/$/,'').replace(/\/v1$/,'')+'/v1/chat/completions';
  this.apiKey=apiKey??null;this.fetchImpl=fetchImpl;this.traceDirectory=traceDirectory??join(root,'outputs/fire_episode_v2/model_calls');this.calls=0;this.active=false;
 }
 credential(){if(!this.apiKey){try{this.apiKey=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',join(directory,'model-credential.ps1'),'-Mode','Get','-Provider',this.config.credentialProvider??'default'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}).trim();}catch{throw Error('Cannot load current-user Windows model credential');}}assert(this.apiKey,'model credential missing');return this.apiKey;}
 info(){return {model:this.config.model,baseUrl:this.config.baseUrl,apiStyle:this.config.apiStyle,promptSha256:this.promptSha256,configSha256:this.configSha256,maxCallsPerEpisode:this.config.maxCallsPerEpisode,sessionCalls:this.calls,maxCallsPerServerSession:this.config.maxCallsPerServerSession,latencyMode:this.config.latencyMode};}
 redact(text){return String(text).split(this.apiKey||'__no_key__').join('[REDACTED]').replace(/sk-[a-zA-Z0-9_-]{16,}/g,'[REDACTED]');}
 inspect(raw){
  const input=sanitizeInput(raw),request=requestBody(input,this.config,this.prompt);
  return this.inspectRequest(input,request);
 }
 inspectRequest(input,request){
  // Mirror the actual request without credentials, image payload duplication, or hidden provider reasoning.
  const images=request.messages[1].content.filter(part=>part.type==='image_url');
  return {requestSha256:hash(JSON.stringify(request)),model:request.model,systemPrompt:request.messages[0].content,
   metadataText:request.messages[1].content[0].text,parameters:requestParameters(request),
   attachments:[...input.packets.map(p=>({...p,group:'current'})),...(input.recentViews??[]).flatMap(v=>v.packets.map(p=>({...p,group:`history-${v.tick}`})))].filter(p=>p.valid).map((p,i)=>{const bytes=Buffer.from(p.image.slice(22),'base64');return {group:p.group,sensorId:p.sensorId,tick:p.tick,sha256:hash(bytes),bytes:bytes.length,detail:images[i].image_url.detail};})};
 }
 async decide(raw){
  assert(!this.active,'model request already in progress');assert(this.calls<this.config.maxCallsPerServerSession,'model session request budget exhausted');
  const input=sanitizeInput(raw),request=requestBody(input,this.config,this.prompt),requestJson=JSON.stringify(request);
  const key=this.credential(),callId=randomUUID();this.active=true;this.calls++;const started=Date.now();
  const trace={schema:'fire-model-call-v1',callId,startedAt:new Date(started).toISOString(),...this.info(),requestSha256:hash(requestJson),requestParameters:requestParameters(request),input:structuredClone(input)};
  for(const p of trace.input.packets)if(p.valid){const bytes=Buffer.from(p.image.slice(22),'base64');p.image={sha256:hash(bytes),bytes:bytes.length};}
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
   action=parseAction(body);trace.action=action;trace.ok=true;
  }catch(e){trace.ok=false;trace.error=this.redact(e.name==='TimeoutError'?'model request timeout':e.message);}
  finally{trace.latencyMs=Date.now()-started;this.active=false;mkdirSync(this.traceDirectory,{recursive:true});writeFileSync(join(this.traceDirectory,callId+'.json'),JSON.stringify(trace,null,2));}
  return {ok:trace.ok,callId,action,latencyMs:trace.latencyMs,usage:trace.usage??null,responseModel:trace.responseModel??null,error:trace.error??null,promptSha256:this.promptSha256,configSha256:this.configSha256,inspection:this.inspectRequest(input,request),outputText};
 }
}
