import {readFileSync} from 'node:fs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {sanitizeInput} from './model-gateway.mjs';
import {PROTOCOL,validateVisualAction,visualInput} from './visual-protocol.mjs';
const assert=(v,m)=>{if(!v)throw Error(m);};
export class VisualGateway extends CandidateGateway{
 constructor(options={}){super({...options,prompt:options.prompt??readFileSync(new URL('./visual-prompt.txt',import.meta.url),'utf8')});}
 cleanInput(raw){
  assert(raw?.protocol===PROTOCOL,'visual protocol required');assert(typeof raw.observationId==='string'&&raw.observationId.length>0&&raw.observationId.length<=160,'observation ID required');
  assert(Array.isArray(raw.history)&&raw.history.length<=20,'invalid history');
  for(const h of raw.history)assert(!validateVisualAction(h.action),'invalid visual history');
  const safe=sanitizeInput({...raw,history:raw.history.map(h=>({...h,action:h.action.type==='visualMove'?{type:'moveTo',viewpoint:'inspect'}:h.action}))});
  assert(safe.packets.every(p=>p.tick===safe.proprioception.tick),'fresh visual frames required');
  safe.history.forEach((h,i)=>{h.action=structuredClone(raw.history[i].action);});
  return visualInput(safe.proprioception,safe.packets,safe.history,raw.observationId);
 }
 parseAction(body,input){
  const c=body.choices?.[0];assert(c?.finish_reason==='stop'&&!c.message?.refusal,'incomplete or refused response');
  const text=c.message?.content;assert(typeof text==='string'&&text.length<12000,'missing action text');
  let action;try{action=JSON.parse(text);}catch{throw Error('invalid action JSON');}
  const invalid=validateVisualAction(action,{id:input.observationId,tick:input.packets[0].tick,currentTick:input.proprioception.tick,packets:input.packets});assert(!invalid,invalid);return action;
 }
}
