import {Navigation,DT,TARGETS,WAYPOINTS,replay as replayV1} from './episode-v1.mjs';
import {validateAction,SENSOR_IDS} from './protocol.mjs';
export {Navigation,DT,TARGETS,WAYPOINTS};
const copy=structuredClone,clamp=x=>Math.max(0,Math.min(1,x));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export class Episode {
 constructor(nav,config={},seed=1,runId='local-run'){this.nav=nav;this.reset(config,seed,runId);}
 reset(config={},seed=1,runId='local-run'){
  this.config={version:2,scenario:'tv',duration:120,resource:18,speed:.5,cooling:7,smokeDecay:9,effectiveness:1,reignite:false,reigniteDelay:6,onset:6,decisionLatency:0,occlusionUntil:0,thermalDropout:null,...config};
  if(!['tv','tv-benign','stove','stove-abnormal'].includes(this.config.scenario))throw Error('unknown scenario');
  for(const k of ['duration','resource','speed','cooling','smokeDecay','reigniteDelay','onset'])if(!Number.isFinite(this.config[k])||this.config[k]<=0)throw Error('invalid '+k);
  for(const k of ['effectiveness','decisionLatency','occlusionUntil'])if(!Number.isFinite(this.config[k])||this.config[k]<0)throw Error('invalid '+k);
  const drop=this.config.thermalDropout;if(drop&&(!Array.isArray(drop)||drop.length!==2||!drop.every(Number.isFinite)||drop[0]<0||drop[1]<=drop[0]))throw Error('invalid dropout');
  this.seed=seed>>>0;this.id=String(runId);this.tick=0;this.remainder=0;this.pending=null;this.done=false;this.outcome=null;this.resources=this.config.resource;
  this.robot=copy(this.startPosition);if(!this.nav.free(this.robot))throw Error('blocked start');
  this.heading=this.kitchen?0:Math.atan2(-(-4.43-this.robot[1]),4.25-this.robot[0]);
  this.dose=0;this.extinguishedAt=null;this.reignited=false;this.lastResult=null;this.commands=[];this.events=[];this.observations=[];this.misappliedResource=0;
  this.event('reset',{config:this.config,seed:this.seed});return this.state();
 }
 get startPosition(){return WAYPOINTS[this.kitchen?'kitchen':'start'];}
 get kitchen(){return this.config.scenario.startsWith('stove');}
 get abnormal(){return ['tv','stove-abnormal'].includes(this.config.scenario);}
 get target(){return this.kitchen?'stove':'tv';}
 get time(){return this.tick*DT;}
 event(type,data={}){const e={sequence:this.events.length,tick:this.tick,simTime:this.time,type,...copy(data)};this.events.push(e);return e;}
 fields(){
  const t=this.time,off=this.extinguishedAt!==null,age=off?t-this.extinguishedAt:0;
  if(this.config.scenario==='tv-benign')return {flame:0,smoke:0,heat:0,burner:0,stoveFlame:0,stoveHeat:0,sourceTime:0};
  if(this.config.scenario==='stove')return {flame:0,smoke:0,heat:0,burner:t>=1?.65:0,stoveFlame:0,stoveHeat:t>=1?.65:0,sourceTime:0};
  const origin=this.kitchen?this.config.onset:3.2;
  const active=off?0:clamp((t-origin)/2)*(1-clamp(this.dose/4)*.85);
  const heat=off?Math.exp(-age/this.config.cooling):clamp((t-(this.kitchen?origin:0))/4);
  if(this.kitchen)return {flame:0,smoke:0,heat:0,burner:off?0:t>=1?.65:0,stoveFlame:active,stoveHeat:off?heat:Math.max(t>=1?.65:0,heat),sourceTime:0};
  return {flame:active,smoke:off?Math.exp(-age/this.config.smokeDecay):clamp((t-.4)/3),heat,burner:0,stoveFlame:0,stoveHeat:0,sourceTime:Math.min(off?this.extinguishedAt:t,10)};
 }
 state(){return {id:this.id,tick:this.tick,simTime:this.time,robot:copy(this.robot),heading:this.heading,resources:this.resources,pending:copy(this.pending),done:this.done,outcome:copy(this.outcome),fields:this.fields(),extinguishedAt:this.extinguishedAt};}
 proprioception(){const p=this.pending;return {tick:this.tick,simTime:this.time,robot:copy(this.robot),heading:this.heading,resources:this.resources,busy:!!p,done:this.done,
  activeTask:p?{type:p.publicType??p.type,...(p.viewpoint?{viewpoint:p.viewpoint}:{}),...(p.target?{target:p.target}:{}),...(Number.isFinite(p.remaining)?{remainingTicks:p.remaining}:{})}:null,lastAction:copy(this.lastResult)};}
 command(action){
  if(this.done)return {ok:false,reason:'episode-ended'};if(this.pending)return {ok:false,reason:'busy'};
  const a=copy(action),invalid=validateAction(a);this.commands.push({tick:this.tick,action:a});this.event('command',{action:a});
  const fail=reason=>{this.lastResult={ok:false,reason,action:a?.type??'invalid'};this.event('action-result',this.lastResult);return copy(this.lastResult);};
  if(invalid)return fail(invalid);
  if(a.type==='moveTo'){
   const path=this.nav.path(this.robot,WAYPOINTS[a.viewpoint]);if(!path)return fail('unreachable');
   this.pending={...a,path,index:1};return {ok:true};
  }
  if(a.type==='wait'||a.type==='suppress'){
   if(a.type==='suppress'&&this.resources<1e-9)return fail('resource-exhausted');
   this.pending={...a,remaining:Math.ceil(a.duration/DT),used:0};return {ok:true};
  }
  this.lastResult={ok:true,reason:'report-recorded',action:a.type};this.finish(a.conclusion??'unresolved');return {ok:true};
 }
 step(){
  if(this.done)return;this.tick++;const p=this.pending;
  if(p?.type==='moveTo'){
   let budget=this.config.speed*DT;
   while(budget>1e-10&&p.index<p.path.length){const dest=p.path[p.index],d=dist(this.robot,dest),f=d?Math.min(1,budget/d):1;
    this.heading=Math.atan2(-(dest[1]-this.robot[1]),dest[0]-this.robot[0]);this.robot=[this.robot[0]+(dest[0]-this.robot[0])*f,this.robot[1]+(dest[1]-this.robot[1])*f];budget-=d*f;if(f===1)p.index++;
   }
   if(p.index===p.path.length){const target=TARGETS[this.target].position;this.heading=Math.atan2(-(target[2]-this.robot[1]),target[0]-this.robot[0]);this.complete({ok:true,reason:'arrived'});}
  }else if(p){
   if(p.type==='suppress'){
    const use=Math.min(DT,this.resources);this.resources=Math.max(0,this.resources-use);p.used+=use;
    const inZone=dist(this.robot,WAYPOINTS[p.target==='tv'?'operate':'kitchen'])<=.22;
    const sourceActive=this.abnormal&&p.target===this.target&&this.time>=(this.kitchen?this.config.onset:3.2);
    if(!sourceActive)this.misappliedResource+=use;
    if(inZone&&sourceActive&&use>0){this.dose+=use*this.config.effectiveness*(.95+(this.seed%11)/100);
     if(this.dose>=4&&this.extinguishedAt===null){this.extinguishedAt=this.time;this.event('source-suppressed');}
    }
   }
   p.remaining--;
   // Execution receipt must not reveal hidden suppression efficacy.
   if(p.remaining<=0)this.complete(p.type==='suppress'?{ok:true,reason:'skill-executed',used:p.used}:{ok:true,reason:'wait-complete'});
  }
  if(this.config.reignite&&!this.reignited&&this.extinguishedAt!==null&&this.time-this.extinguishedAt>=this.config.reigniteDelay){this.extinguishedAt=null;this.dose=0;this.reignited=true;this.event('source-reignited');}
  if(this.time>=this.config.duration)this.finish('timeout');
 }
 complete(result){this.lastResult={...result,action:this.pending.type};this.event('action-result',this.lastResult);this.pending=null;}
  cancelPending(reason='operator-stop'){
    if(!this.pending)return false;const action=this.pending.publicType??this.pending.type;this.pending=null;
    this.lastResult={ok:false,reason,action};this.event('task-cancelled',{action,reason});this.event('action-result',this.lastResult);return true;
  }
 advance(seconds,{stopAtActionEnd=false}={}){
  if(!Number.isFinite(seconds)||seconds<0)throw Error('invalid elapsed time');this.remainder+=seconds;
  while(this.remainder+1e-9>=DT&&!this.done){this.remainder-=DT;this.step();if(stopAtActionEnd&&!this.pending){this.remainder=0;break;}}
  if(this.done)this.remainder=0;
 }
 elapse(seconds){
  if(this.pending)throw Error('decision latency during action');if(!Number.isFinite(seconds)||seconds<0||seconds>60)throw Error('invalid latency');
  this.event('decision-delay',{seconds});for(let i=0;i<Math.ceil(seconds/DT)&&!this.done;i++)this.step();
 }
 sensorAvailable(id){const d=this.config.thermalDropout;return !(id==='robot-thermal'&&d&&this.time>=d[0]&&this.time<d[1]);}
 recordObservation(packets){
  for(const p of packets)if(p.tick!==this.tick||p.simTime!==this.time||p.episodeId!==this.id||!SENSOR_IDS.includes(p.sensorId))throw Error('stale observation');
  const start=this.observations.length;this.observations.push(...copy(packets));this.event('observe',{sensorIds:packets.map(p=>p.sensorId),observationIndices:packets.map((_,i)=>start+i)});
 }
 finish(conclusion){
  const f=this.fields(),heat=this.kitchen?f.stoveHeat:f.heat;
  const recent=this.observations.filter(o=>o.tick>=this.tick-200&&o.tick<=this.tick&&o.valid);
  const pair=rows=>rows.some(a=>rows.some(b=>b.tick-a.tick>=40));
  const last=rows=>rows.at(-1);
  const thermal=recent.filter(o=>o.sensorId==='robot-thermal'&&o.cues?.[this.target]?.visible);
  const cold=thermal.filter(o=>o.cues[this.target].hotFraction<.015);
  const latestThermal=last(this.observations.filter(o=>o.sensorId==='robot-thermal'));
  const verified=pair(cold)&&!!latestThermal?.valid&&latestThermal.cues?.[this.target]?.visible===true&&latestThermal.cues[this.target].hotFraction<.015&&this.tick-latestThermal.tick<=60;
  const truthControlled=this.abnormal&&this.extinguishedAt!==null&&heat<.18&&(!this.config.reignite||this.reignited);
  const normalRows=recent.filter(o=>this.kitchen?o.sensorId==='fixed-rgb'&&o.cues?.stove?.visible&&o.cues.stove.blueChangeFraction>.0005&&o.cues.stove.warmChangeFraction<.005:o.sensorId==='robot-thermal'&&o.cues?.tv?.visible&&o.cues.tv.hotFraction<.015);
  const latestNormal=last(this.observations.filter(o=>o.sensorId===(this.kitchen?'fixed-rgb':'robot-thermal')));
  const normalVerified=this.time>=12&&pair(normalRows)&&last(normalRows)===latestNormal&&this.tick-(latestNormal?.tick??-Infinity)<=60;
  const success=conclusion==='normal'&&!this.abnormal&&normalVerified&&this.resources===this.config.resource||conclusion==='controlled'&&truthControlled&&verified;
  this.outcome={conclusion,success,truthControlled,verified,normalVerified,elapsed:this.time,resourceUsed:this.config.resource-this.resources,misappliedResource:this.misappliedResource,
   falseClearance:['normal','controlled'].includes(conclusion)&&!success,unresolved:['unresolved','timeout'].includes(conclusion),sourceSuppressed:this.extinguishedAt!==null};
  this.done=true;this.pending=null;this.event('finish',{outcome:this.outcome});
 }
 export(){return {schema:'fire-episode-v2',runId:this.id,config:copy(this.config),seed:this.seed,navigationSourceSha256:this.nav.data.sourceSha256,commands:copy(this.commands),events:copy(this.events),observations:copy(this.observations),final:this.state(),scope:'Abstract transitions; geometry-aware synthetic sensors; not calibrated fire physics.'};}
}
export function replay(log,nav){
 if(log.schema==='fire-episode-v1')return replayV1(log,nav);
 if(log.schema!=='fire-episode-v2'||log.navigationSourceSha256!==nav.data.sourceSha256)throw Error('replay schema/navigation mismatch');
 const e=new Episode(nav,log.config,log.seed,log.runId);
 for(const event of log.events){
  if(!['command','decision-delay','observe','task-cancelled'].includes(event.type))continue;
  while(e.tick<event.tick&&!e.done)e.step();if(e.tick!==event.tick)throw Error('event time mismatch');
  if(event.type==='command')e.command(event.action);
  if(event.type==='decision-delay')e.elapse(event.seconds);
  if(event.type==='task-cancelled')e.cancelPending(event.reason);
  if(event.type==='observe')e.recordObservation(event.observationIndices.map(i=>log.observations[i]));
 }
 while(e.tick<log.final.tick&&!e.done)e.step();return e;
}
