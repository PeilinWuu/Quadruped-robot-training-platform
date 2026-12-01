import {RulePolicy} from './policy-v2.mjs';
// Compatibility controller for the demo; all position choices use the public candidate list.
export class CandidateRulePolicy extends RulePolicy {
 decide(input){
  let action=super.decide({...input,map:{...input.map,skills:{tv:'operate',stove:'kitchen'}}});
  if(action?.type==='moveTo'){
   const target=action.viewpoint==='kitchen'?'stove':'tv',role=action.viewpoint==='inspect'?'observe':'work';
   const candidate=input.map.candidates.candidates.find(c=>c.target===target&&c.role===role);
   action=candidate?{type:'moveTo',viewpoint:candidate.id}:{type:'report',conclusion:'unresolved'};
   const last=this.decisions.at(-1);last.action=action;last.reason+=candidate?'；使用当前几何候选位置':'；当前没有可达且通视的候选位置';
  }
  return action;
 }
}
