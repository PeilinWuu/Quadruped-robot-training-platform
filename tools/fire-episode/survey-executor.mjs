// Executes a bounded information-gathering plan using only current public geometry.
export async function executeSurvey({targets,allowedTargets=['tv','stove'],getCandidates,move,observe,onStep=async()=>{},cancelled=()=>false,ended=()=>false}){
 if(!Array.isArray(targets)||targets.length<1||targets.length>2||targets.some(t=>!allowedTargets.includes(t))||new Set(targets).size!==targets.length)throw Error('invalid-survey-plan');
 const steps=[],views=[];
 for(const target of targets){
  if(cancelled()||ended())return {ok:false,reason:cancelled()?'operator-stop':'episode-ended',action:'survey',steps,views};
  const candidates=getCandidates().filter(c=>c.target===target&&c.role==='observe').sort((a,b)=>a.pathLength-b.pathLength||(b.geometricVisibility??0)-(a.geometricVisibility??0));
  if(!candidates.length){const reason=`no-observation-candidate:${target}`;steps.push({target,ok:false,reason});return {ok:false,reason,action:'survey',steps,views};}
  const action={type:'moveTo',viewpoint:candidates[0].id},result=await move(action);
  steps.push({target,action,result:structuredClone(result)});await onStep({target,action,result,steps:structuredClone(steps)});
  if(!result?.ok)return {ok:false,reason:result?.reason??'navigation-failed',action:'survey',steps,views};
  if(cancelled()||ended())return {ok:false,reason:cancelled()?'operator-stop':'episode-ended',action:'survey',steps,views};
  const packets=await observe();
  if(!Array.isArray(packets)||packets.length!==3||JSON.stringify(packets.map(p=>p.sensorId))!==JSON.stringify(['fixed-rgb','robot-rgb','robot-thermal'])||packets.some(p=>p.tick!==packets[0].tick||p.simTime!==packets[0].simTime||p.simTime!==p.tick*.05))throw Error('survey requires synchronized three-sensor observation');
  views.push({tick:packets[0].tick,packets:structuredClone(packets)});
 }
 return {ok:true,reason:'survey-complete',action:'survey',steps,views};
}
