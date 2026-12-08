
import {readFileSync} from 'node:fs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {generateCandidates} from './candidate-planner.mjs';
import {requestBody,sanitizeInput} from './model-gateway.mjs';
import {COMMANDER_LIMIT} from './rgb-sentinel.mjs';

export const COMMANDER_MODE='MLLM_GC';
export {COMMANDER_LIMIT};
const DIRECTIONS=new Set(['delegate_suppress','normal_clearance','inspect_target','delegate_suppress_visual']);
const prompt=readFileSync(new URL('./commander-prompt.txt',import.meta.url),'utf8');

export function parseDirective(body,targets) {
 const choice=body.choices?.[0];
 if(choice?.finish_reason!=='stop'||choice.message?.refusal||typeof choice.message?.content!=='string')
  throw Error('incomplete or refused directive');
 const directive=JSON.parse(choice.message.content);
 if(!directive||Array.isArray(directive)||!DIRECTIONS.has(directive.directive))
  throw Error('invalid semantic directive or unmapped target');
 if(directive.directive==='delegate_suppress_visual'){
  if(Object.keys(directive).length!==3||!['fixed-rgb','robot-rgb'].includes(directive.sensor)||
   !Array.isArray(directive.point)||directive.point.length!==2||directive.point.some(v=>!Number.isFinite(v)||v<0||v>1))
   throw Error('invalid visual suppression point');
  return {directive:directive.directive,sensor:directive.sensor,point:directive.point};
 }
 if(Object.keys(directive).length!==2||!targets.some(target=>target.id===directive.target))
  throw Error('invalid semantic directive or unmapped target');
 return {directive:directive.directive,target:directive.target};
}

export class CommanderGateway extends CandidateGateway {
 constructor(options){
  super({...options,prompt});
  this.episodeCalls=new Map();
  this.visualDelegations=new Set();
 }
 promptFor(){return this.prompt;}
 cleanInput(raw) {
  // Rebuild the mapped targets from server-side public geometry and accept only
  // the public anchor of a temporary target requested in the preceding call.
  const p=raw?.proprioception;
  const safe=sanitizeInput({proprioception:{...p,lastAction:null},packets:raw?.packets,history:[]});
  const present=raw.map?.candidates?.screenPresent;
  if(typeof present!=='boolean'||p.busy||safe.packets.some(packet=>packet.tick!==p.tick))
   throw Error('commander requires idle, current, synchronized public observations');
  const catalog=generateCandidates(this.nav,this.geometry,{robot:safe.proprioception.robot,tick:p.tick,screenPresent:present});
  const anchor=raw.visualTargetAnchor;
  if(anchor!==undefined){
   if(!this.visualDelegations.has(raw.episodeId)||!Array.isArray(anchor)||anchor.length!==3||!anchor.every(Number.isFinite))
    throw Error('invalid public visual target anchor');
   catalog.targets.push({id:'visual_target_1',position:[...anchor]});
  }
  if(!catalog.targets.some(target=>target.id===p.cameraTarget)) throw Error('invalid current camera target');
  const sentinel=raw?.sentinel;
  const safeSentinel=sentinel&&typeof sentinel==='object'?{
   triggerReason:['fixed-rgb-anomaly','normal-window-elapsed'].includes(sentinel.triggerReason)?sentinel.triggerReason:null,
   triggerSimTime:Number.isFinite(sentinel.triggerSimTime)?sentinel.triggerSimTime:null,
   warmChangePixels:Number.isFinite(sentinel.warmChangePixels)?sentinel.warmChangePixels:null,
  }:null;
  return {protocol:'fire-semantic-commander-v1',packets:safe.packets,
   proprioception:{tick:p.tick,simTime:p.simTime,robot:safe.proprioception.robot,
    heading:p.heading,resources:p.resources,cameraTarget:p.cameraTarget},
   map:{targets:catalog.targets,screenPresent:catalog.screenPresent},sentinel:safeSentinel};
 }
 buildRequest(input){return requestBody(input,this.config,this.prompt);}
 parseAction(body,input){return parseDirective(body,input.map.targets);}
 async decide(raw){
  const episodeId=raw?.episodeId;
  if(typeof episodeId!=='string'||!/^[a-zA-Z0-9-]{1,100}$/.test(episodeId))
   throw Error('invalid commander episode ID');
  const count=this.episodeCalls.get(episodeId)??0;
  if(count>=COMMANDER_LIMIT) throw Error('commander episode request budget exhausted');
  // Requests that may have reached the provider consume budget even on error.
  this.episodeCalls.set(episodeId,count+1);
  const reply=await super.decide(raw);
  if(count===0&&reply.ok&&reply.action.directive==='delegate_suppress_visual') this.visualDelegations.add(episodeId);
  return reply;
 }
}
