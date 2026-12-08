import {ThermalEpisode} from './episode-v3-thermal.mjs';
import {DT} from './episode-v2.mjs';
import {generateCandidates,workEligibility} from './candidate-planner.mjs';
import {validateAction,PLAN_ACTIONS} from './candidate-protocol.mjs';
const copy=structuredClone,distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

// Application experiment. V2/V3 benchmark source is deliberately not modified.
export class CandidateEpisode extends ThermalEpisode {
 reset(config={},seed=1,runId='candidate-run'){
  super.reset(config,seed,runId);if(this.initialGeometry)this.geometry=copy(this.initialGeometry);
  this.visualTargetRegistration=null;this.cameraTarget=this.kitchen?'stove':'tv';this.catalogCache=null;return this.state();
 }
 constructor(nav,geometry,config={},seed=1,runId='candidate-run'){
  super(nav,config,seed,runId);this.geometry=geometry;this.initialGeometry=copy(geometry);
  this.visualTargetRegistration=null;this.cameraTarget=this.kitchen?'stove':'tv';this.catalogCache=null;
 }
 get screenPresent(){return this.time<this.config.occlusionUntil;}
 get sourceOnset(){return this.kitchen?this.config.onset:3.2;}
 candidates(){
  const key=JSON.stringify([this.tick,this.robot,this.screenPresent]);
  if(this.catalogCache?.key!==key)this.catalogCache={key,value:generateCandidates(this.nav,this.geometry,{robot:this.robot,tick:this.tick,screenPresent:this.screenPresent})};
  return copy(this.catalogCache.value);
 }
 state(){return {...super.state(),navigationMode:'dynamic-candidates',cameraTarget:this.cameraTarget??(this.kitchen?'stove':'tv')};}
 proprioception(){return {...super.proprioception(),cameraTarget:this.cameraTarget};}
 canSuppress(target){return workEligibility(this.nav,this.geometry,this.robot,target,this.screenPresent);}
 treatmentHits(target){return this.abnormal&&target===this.target&&this.time>=this.sourceOnset;}
 registerVisualTarget(registration,{replace=false}={}){
  const {id,anchor,samples,visibleByCell}=registration??{};
  if(this.done||this.pending||id!=='visual_target_1'||
   (replace?this.visualTargetRegistration?.id!==id:Object.hasOwn(this.geometry.targets,id))||
   !Array.isArray(anchor)||anchor.length!==3||!anchor.every(Number.isFinite)||
   !Array.isArray(samples)||samples.length<3||samples.length>64||samples.some(point=>!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite))||
   !Array.isArray(visibleByCell)||visibleByCell.length!==this.geometry.cells.length||
   visibleByCell.some(indices=>!Array.isArray(indices)||indices.some(index=>!Number.isInteger(index)||index<0||index>=samples.length)))
   throw Error('invalid visual target registration');
  const row={id,anchor:[...anchor],samples:copy(samples),visibleByCell:copy(visibleByCell)};
  this.geometry={...this.geometry,targets:{...this.geometry.targets,[id]:{position:[...anchor],samples:copy(samples)}},
   cells:this.geometry.cells.map((cell,index)=>({...cell,visible:{...cell.visible,[id]:copy(visibleByCell[index])}}))};
  this.visualTargetRegistration=row;
  this.catalogCache=null;
  if(replace&&this.cameraTarget===id)this.navigationArrived({target:id});
  const reason=replace?'visual-target-relocalized':'visual-target-registered';
  this.event(reason,{registration:row});
  return {ok:true,reason,target:id};
 }
 navigationArrived(p){this.cameraTarget=p.target;const target=this.geometry.targets[p.target].position;this.heading=Math.atan2(-(target[2]-this.robot[1]),target[0]-this.robot[0]);}
 command(action){
  if(this.done)return {ok:false,reason:'episode-ended'};if(this.pending)return {ok:false,reason:'busy'};
  const a=copy(action),catalog=this.candidates(),invalid=validateAction(a,catalog);
  this.commands.push({tick:this.tick,action:a});this.event('command',{action:a});
  const fail=reason=>{this.lastResult={ok:false,reason,action:a?.type??'invalid'};this.event('action-result',this.lastResult);return copy(this.lastResult);};
  if(invalid)return fail(invalid);
  if(PLAN_ACTIONS.includes(a.type))return fail('requires-local-executor');
  if(a.type==='moveTo'){
   const candidate=catalog.candidates.find(c=>c.id===a.viewpoint),path=this.nav.path(this.robot,candidate.position);
   if(!path)return fail('unreachable');
   this.event('candidate-selected',{revision:catalog.revision,candidate});
   this.pending={...a,path,index:1,target:candidate.target};return {ok:true};
  }
  if(a.type==='wait'||a.type==='suppress'){
   if(a.type==='suppress'){
    if(this.resources<1e-9)return fail('resource-exhausted');
    const eligibility=this.canSuppress(a.target);
    if(!eligibility.ok)return fail(eligibility.reason);
   }
   this.pending={...a,remaining:Math.ceil(a.duration/DT),used:0};return {ok:true};
  }
  this.lastResult={ok:true,reason:'report-recorded',action:a.type};this.finish(a.conclusion??'unresolved');return {ok:true};
 }
 step(){
  if(this.done)return;
  const before=this.heatDrive();this.thermalStepping=true;
  try{
   this.tick++;const p=this.pending;
   if(p?.type==='moveTo'){
    let budget=this.config.speed*DT;
    while(budget>1e-10&&p.index<p.path.length){const dest=p.path[p.index],d=distance(this.robot,dest),f=d?Math.min(1,budget/d):1;
     this.heading=Math.atan2(-(dest[1]-this.robot[1]),dest[0]-this.robot[0]);
     this.robot=[this.robot[0]+(dest[0]-this.robot[0])*f,this.robot[1]+(dest[1]-this.robot[1])*f];budget-=d*f;if(f===1)p.index++;
    }
    if(p.index===p.path.length){this.navigationArrived(p);this.complete({ok:true,reason:'arrived'});}
   }else if(p){
    if(p.type==='suppress'){
     const eligibility=this.canSuppress(p.target);
     if(!eligibility.ok){this.complete({ok:false,reason:eligibility.reason,used:p.used});}
     else{
      const use=Math.min(DT,this.resources);this.resources=Math.max(0,this.resources-use);p.used+=use;
      const active=this.treatmentHits(p.target);
      if(!active)this.misappliedResource+=use;
      if(active&&use>0){this.dose+=use*this.config.effectiveness*(.95+(this.seed%11)/100);
       if(this.dose>=4&&this.extinguishedAt===null){this.extinguishedAt=this.time;this.event('source-suppressed');}}
     }
    }
    if(this.pending){p.remaining--;if(p.remaining<=0)this.complete(p.type==='suppress'?{ok:true,reason:'skill-executed',used:p.used}:{ok:true,reason:'wait-complete'});}
   }
   if(this.config.reignite&&!this.reignited&&this.extinguishedAt!==null&&this.time-this.extinguishedAt>=this.config.reigniteDelay){this.extinguishedAt=null;this.dose=0;this.reignited=true;this.event('source-reignited');}
   if(this.time>=this.config.duration)this.finish('timeout');
  }finally{this.thermalStepping=false;}
  const after=this.heatDrive();
  for(const target of Object.keys(this.surfaceHeat)){const drive=(before[target]+after[target])/2,tau=drive>this.surfaceHeat[target]?this.config.thermalHeatingSeconds:this.config.thermalCoolingSeconds;
   this.surfaceHeat[target]=drive+(this.surfaceHeat[target]-drive)*Math.exp(-DT/tau);}
  if(this.deferredFinish!==null){const conclusion=this.deferredFinish;this.deferredFinish=null;this.finish(conclusion);}
 }
 export(){return {...super.export(),schema:'fire-episode-candidates-v1',candidateGeometry:this.initialGeometry,
  scope:'Known-map candidate selection with abstract geometric work envelope and continuous relative heat. No learned navigation or calibrated safety distance.'};}
}
export function replayCandidates(log,nav,geometry=log.candidateGeometry,EpisodeClass=CandidateEpisode){
 if(log.schema!=='fire-episode-candidates-v1'||log.navigationSourceSha256!==nav.data.sourceSha256||JSON.stringify(geometry)!==JSON.stringify(log.candidateGeometry))throw Error('candidate replay geometry mismatch');
 const e=new EpisodeClass(nav,geometry,log.config,log.seed,log.runId);
 for(const event of log.events){
  if(!['command','decision-delay','observe','task-cancelled','visual-target-registered','visual-target-relocalized'].includes(event.type))continue;
  while(e.tick<event.tick&&!e.done)e.step();if(e.tick!==event.tick)throw Error('candidate replay event time mismatch');
  if(event.type==='command')e.command(event.action);
  if(event.type==='decision-delay')e.elapse(event.seconds);
  if(event.type==='task-cancelled')e.cancelPending(event.reason);
  if(event.type==='visual-target-registered'||event.type==='visual-target-relocalized')
   e.registerVisualTarget(event.registration,{replace:event.type==='visual-target-relocalized'});
  if(event.type==='observe')e.recordObservation(event.observationIndices.map(i=>log.observations[i]));
 }
 while(e.tick<log.final.tick&&!e.done)e.step();
 if(JSON.stringify(e.commands)!==JSON.stringify(log.commands)||JSON.stringify(e.events.filter(v=>v.type==='candidate-selected'))!==JSON.stringify(log.events.filter(v=>v.type==='candidate-selected')))throw Error('candidate selection replay mismatch');
 return e;
}
