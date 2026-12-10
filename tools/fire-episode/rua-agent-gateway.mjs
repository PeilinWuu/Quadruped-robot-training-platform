import {readFileSync} from 'node:fs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {hash} from './model-gateway.mjs';
import {VIEWS} from './online-mapper.mjs';

const prompt=readFileSync(new URL('rua-agent-prompt.txt',import.meta.url),'utf8');
const DATA_IMAGE=/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export const RUA_SAFETY_CAP=30;

const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
function publicState(raw={}){
 const observation={};
 for(const view of VIEWS){
  const v=raw?.viewClearance?.[view];
  if(!v||!Number.isFinite(v.openDepthM)||v.openDepthM<0||v.openDepthM>4.5||
   !(v.bestNewFloor===null||validPoint(v.bestNewFloor))||
   typeof v.leadsToVisited!=='boolean'||typeof v.leadsToFrontier!=='boolean')continue;
  observation[view]={openDepthM:v.openDepthM,bestNewFloor:v.bestNewFloor?.slice()??null,
   leadsToVisited:v.leadsToVisited,leadsToFrontier:v.leadsToFrontier};
 }
 const pose=raw?.pose;
 return {
  simTime:Number.isFinite(raw?.simTime)&&raw.simTime>=0?raw.simTime:0,
  step:Number.isSafeInteger(raw?.step)&&raw.step>=0?raw.step:0,
  fireMapped:raw?.fireMapped===true,workPoseReady:raw?.workPoseReady===true,
  survivorCount:Number.isSafeInteger(raw?.survivorCount)&&raw.survivorCount>=0?raw.survivorCount:0,
  pose:Array.isArray(pose)&&pose.length===2&&pose.every(Number.isFinite)?pose.slice():null,
  headingDeg:Number.isFinite(raw?.headingDeg)&&raw.headingDeg>=0&&raw.headingDeg<360?raw.headingDeg:null,
  viewClearance:observation,
  revisitWarning:['visited-position','repeat-inspect'].includes(raw?.revisitWarning)?raw.revisitWarning:null,
 };
}

export function parseRuaToolCall(body){
 const choice=body.choices?.[0];
 if(choice?.finish_reason!=='stop'||choice.message?.refusal||typeof choice.message?.content!=='string')
  throw Error('incomplete RUA response');
 const row=JSON.parse(choice.message.content);
 if(typeof row?.thought!=='string'||!row.thought.trim()||row.thought.length>400)throw Error('invalid RUA thought');
 const {tool,args}=row;
 if(!args||typeof args!=='object'||Array.isArray(args))throw Error('invalid RUA tool args');
 switch(tool){
  case 'navigate_to_pixel':
   if(!VIEWS.includes(args.view)||!validPoint(args.point))throw Error('invalid navigate_to_pixel args');
   return {thought:row.thought.trim(),tool,args:{view:args.view,point:[args.point[0],args.point[1]]}};
  case 'turn_in_place':
   if(!Number.isFinite(args.yawDeltaDeg)||args.yawDeltaDeg<-180||args.yawDeltaDeg>180||Math.abs(args.yawDeltaDeg)<5)
    throw Error('invalid turn_in_place args');
   return {thought:row.thought.trim(),tool,args:{yawDeltaDeg:Math.round(args.yawDeltaDeg)}};
  case 'observe_surroundings':
   if(!['quad','hd_front'].includes(args.mode))throw Error('invalid observe_surroundings args');
   return {thought:row.thought.trim(),tool,args:{mode:args.mode}};
  case 'inspect_3d_point':
   if(!VIEWS.includes(args.view)||!validPoint(args.point))throw Error('invalid inspect_3d_point args');
   return {thought:row.thought.trim(),tool,args:{view:args.view,point:[args.point[0],args.point[1]]}};
  case 'engage_local_suppression':
   if(typeof args.target!=='string'||!args.target.trim())throw Error('invalid engage_local_suppression args');
   return {thought:row.thought.trim(),tool,args:{target:args.target.trim()}};
  case 'mark_survivor':
   if(!VIEWS.includes(args.view)||!validPoint(args.point))throw Error('invalid mark_survivor args');
   return {thought:row.thought.trim(),tool,args:{view:args.view,point:[args.point[0],args.point[1]],note:String(args.note??'survivor').slice(0,120)}};
  case 'finish_mission':
   if(!['controlled','normal','unresolved'].includes(args.conclusion))throw Error('invalid finish_mission args');
   return {thought:row.thought.trim(),tool,args:{conclusion:args.conclusion,summary:String(args.summary??'').slice(0,200)}};
  default:
   throw Error('unknown RUA tool: '+tool);
 }
}

export class RuaAgentGateway extends CandidateGateway{
 constructor(options){super({...options,prompt});this.counts=new Map();this.allowRecovery=options.allowRecovery===true;}
 promptFor(){return prompt;}
 cleanInput(raw){
  if(!Array.isArray(raw.packets)||raw.packets.length<2||raw.packets.length>3)throw Error('invalid RUA image packets');
  const packets=raw.packets.map(p=>{
   if(!['fixed-rgb','quad-views','hd-front','online-map'].includes(p?.sensorId)||!Number.isInteger(p.tick)||p.tick<0||typeof p.image!=='string'||p.image.length>6*1024*1024||!DATA_IMAGE.test(p.image))
    throw Error('invalid RUA image');
   return {valid:true,sensorId:p.sensorId,tick:p.tick,image:p.image};
  });
  const turns=Array.isArray(raw.turns)?raw.turns.slice(-6).map(t=>({
   assistant:typeof t?.assistant==='string'?t.assistant.slice(0,500):'',
   feedback:typeof t?.feedback==='string'?t.feedback.slice(0,500):'',
  })).filter(t=>t.assistant&&t.feedback):[];
  const state=publicState(raw.state);
  return {packets,turns,state,...(this.allowRecovery&&raw.recoverySample===true?{recoverySample:true}:{})};
 }
 buildRequest(input){
  const messages=[{role:'system',content:prompt}];
  for(const t of input.turns){
   messages.push({role:'assistant',content:t.assistant});
   messages.push({role:'user',content:t.feedback});
  }
  const summary='当前公开状态 '+JSON.stringify(publicState(input.state))+'。请结合告警图、机载图和在线地图选择下一步工具。';
  messages.push({
   role:'user',
   content:[
    {type:'text',text:summary},
    ...input.packets.map(p=>({type:'image_url',image_url:{url:p.image}})),
   ],
  });
  const body={
   model:this.config.model,
   temperature:this.allowRecovery&&input.recoverySample===true?.3:(this.config.temperature??0),
   max_tokens:Math.min(this.config.maxTokens??256,160),
   response_format:{type:'json_object'},
   messages,
  };
  if(this.config.enableThinking===false)body.enable_thinking=false;
  return body;
 }
 parseAction(body){return parseRuaToolCall(body);}
 inspectRequest(input,request){
  const lastContent=request.messages.at(-1).content;
  const images=Array.isArray(lastContent)?lastContent.filter(part=>part.type==='image_url'):[];
  return {
   requestSha256:hash(JSON.stringify(request)),
   model:request.model,
   systemPrompt:request.messages[0].content,
   metadataText:Array.isArray(lastContent)?lastContent[0]?.text??'':'',
   parameters:{temperature:request.temperature,max_tokens:request.max_tokens,enable_thinking:request.enable_thinking,turns:input.turns.length},
   attachments:input.packets.map((p,i)=>{
    const bytes=Buffer.from(p.image.slice(p.image.indexOf(',')+1),'base64');
    return {group:'current',sensorId:p.sensorId,tick:p.tick,sha256:hash(bytes),bytes:bytes.length,detail:images[i]?.image_url?.detail??'auto'};
   }),
  };
 }
 decide(raw){
  if(!/^[a-zA-Z0-9-]{1,100}$/.test(raw.episodeId??''))throw Error('invalid RUA episode');
  const n=this.counts.get(raw.episodeId)??0;
  if(n>=RUA_SAFETY_CAP)throw Error('RUA safety turn cap reached');
  this.counts.set(raw.episodeId,n+1);
  return super.decide(raw);
 }
}
