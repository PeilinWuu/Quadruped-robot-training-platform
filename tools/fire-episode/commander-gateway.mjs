
import {readFileSync} from 'node:fs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {generateCandidates} from './candidate-planner.mjs';
import {requestBody,sanitizeInput} from './model-gateway.mjs';

export const COMMANDER_MODE='MLLM_GC';
export const COMMANDER_LIMIT=2;
const DIRECTIONS=new Set(['delegate_suppress','normal_clearance','inspect_target']);
const prompt=readFileSync(new URL('./commander-prompt.txt',import.meta.url),'utf8');

export function parseDirective(body,targets) {
 const choice=body.choices?.[0];
 if(choice?.finish_reason!=='stop'||choice.message?.refusal||typeof choice.message?.content!=='string')
  throw Error('incomplete or refused directive');
 const directive=JSON.parse(choice.message.content);
 if(!directive||Array.isArray(directive)||Object.keys(directive).length!==2||
  !DIRECTIONS.has(directive.directive)||!targets.some(target=>target.id===directive.target))
  throw Error('invalid semantic directive or unmapped target');
 return {directive:directive.directive,target:directive.target};
}

export class CommanderGateway extends CandidateGateway {
 constructor(options){
  super({...options,prompt});
  this.episodeCalls=new Map();
 }
 promptFor(){return this.prompt;}
 cleanInput(raw) {
  // Reconstruct allowed targets from server-side public geometry. No client
  // labels, room identity, outcome, or truth fields cross the provider boundary.
  const p=raw?.proprioception;
  const safe=sanitizeInput({proprioception:{...p,lastAction:null},packets:raw?.packets,history:[]});
  const present=raw.map?.candidates?.screenPresent;
  if(typeof present!=='boolean'||p.busy||safe.packets.some(packet=>packet.tick!==p.tick))
   throw Error('commander requires idle, current, synchronized public observations');
  const catalog=generateCandidates(this.nav,this.geometry,{robot:safe.proprioception.robot,tick:p.tick,screenPresent:present});
  if(!catalog.targets.some(target=>target.id===p.cameraTarget)) throw Error('invalid current camera target');
  return {protocol:'fire-semantic-commander-v1',packets:safe.packets,
   proprioception:{tick:p.tick,simTime:p.simTime,robot:safe.proprioception.robot,
    heading:p.heading,resources:p.resources,cameraTarget:p.cameraTarget},
   map:{targets:catalog.targets,screenPresent:catalog.screenPresent}};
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
  return super.decide(raw);
 }
}
