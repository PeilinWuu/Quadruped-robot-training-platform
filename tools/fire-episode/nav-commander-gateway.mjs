import {readFileSync} from 'node:fs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {requestBody} from './model-gateway.mjs';
import {VIEWS} from './online-mapper.mjs';
const prompt=readFileSync(new URL('nav-commander-prompt.txt',import.meta.url),'utf8');
const compactPrompt=readFileSync(new URL('nav-commander-compact-prompt.txt',import.meta.url),'utf8');
const DATA_IMAGE=/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export const NAV_BUDGET=8;
export function parseNavigation(body){
 const choice=body.choices?.[0];
 if(choice?.finish_reason!=='stop'||choice.message?.refusal)throw Error('incomplete navigation response');
 const row=JSON.parse(choice.message.content);
 if(typeof row?.thought!=='string'||!row.thought.trim()||row.thought.length>400)throw Error('invalid visual description');
 const keys=Object.keys(row).length;
 if(keys===2&&row.directive==='unresolved')return row;
 if(keys===3&&row.directive==='turn_only'&&[90,-90,180].includes(row.yawDeltaDeg))return row;
 if(keys===4&&row.directive==='point_navigate'&&VIEWS.includes(row.view)&&Array.isArray(row.point)&&row.point.length===2&&row.point.every(v=>Number.isFinite(v)&&v>=0&&v<=1))return row;
 throw Error('invalid navigation directive');
}
export class NavCommanderGateway extends CandidateGateway{
 constructor(options){super({...options,prompt});this.counts=new Map();}
 promptFor(){return prompt;}
 cleanInput(raw){
  const compact=Array.isArray(raw.packets)&&raw.packets.length===2&&raw.packets[1]?.sensorId==='quad-views';
  const names=compact?['fixed-rgb','quad-views']:['fixed-rgb',...VIEWS];
  const packets=names.map((sensorId,i)=>{
   const p=raw.packets?.[i];
   if(p?.sensorId!==sensorId||!Number.isInteger(p.tick)||p.tick<0||typeof p.image!=='string'||p.image.length>6*1024*1024||!DATA_IMAGE.test(p.image))throw Error('invalid navigation image');
   if(!compact&&i>1&&p.tick!==raw.packets[1].tick)throw Error('asynchronous onboard views');
   return {valid:true,sensorId,tick:p.tick,image:p.image};
  });
  const history=raw.history;
  if(raw.packets.length!==names.length||!Array.isArray(history)||history.length>NAV_BUDGET)throw Error('invalid navigation history');
  return {packets,compact,steps:history.length,history:history.slice(-4).map(r=>{
   if(!['arrived','turned','blocked','depth-out-of-range','not-floor','no-progress','invalid-point-format','fire-mapped-need-closer-approach','work-pose-blocked'].includes(r.receipt))throw Error('invalid navigation receipt');
   return {receipt:r.receipt,view:VIEWS.includes(r.view)?r.view:null,point:Array.isArray(r.point)&&r.point.length===2&&r.point.every(Number.isFinite)?r.point:null};
  })};
 }
 buildRequest(input){
  const cfg=input.compact?{...this.config,maxTokens:Math.min(this.config.maxTokens??256,120)}:this.config;
  return requestBody(input,cfg,input.compact?compactPrompt:prompt);
 }
 parseAction(body){return parseNavigation(body);}
 decide(raw){
  if(!/^[a-zA-Z0-9-]{1,100}$/.test(raw.episodeId??''))throw Error('invalid navigation episode');
  const n=this.counts.get(raw.episodeId)??0;
  if(n>=NAV_BUDGET)throw Error('navigation budget exhausted');
  this.counts.set(raw.episodeId,n+1);
  return super.decide(raw);
 }
}

