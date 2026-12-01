// Deterministic task model. All numbers below are declared task assumptions.
export const DT = .05;
export const TARGETS = Object.freeze({tv: {position:[4.25,1,-4.43],semantic:'television'},stove:{position:[9.11,.98,-6.8],semantic:'cooking-burner'}});
export const WAYPOINTS = Object.freeze({start:[6.2,-3.4],inspect:[5.6,-3.5],operate:[5.2,-3.78],side:[6.2,-2.9],kitchen:[8.2,-6.8]});
const copy=x=>structuredClone(x);
const clamp=x=>Math.max(0,Math.min(1,x));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export class Navigation {
  constructor(data){this.data=data;}
  index(p){const d=this.data,x=Math.floor((p[0]-d.lower[0])/d.cell),z=Math.floor((p[1]-d.lower[1])/d.cell);return x<0||z<0||x>=d.width||z>=d.height?-1:z*d.width+x;}
  free(p){const i=this.index(p);return i>=0&&!this.data.blocked[i];}
  point(i){const d=this.data;return [d.lower[0]+(i%d.width+.5)*d.cell,d.lower[1]+(Math.floor(i/d.width)+.5)*d.cell];}
  segment(a,b){const n=Math.max(1,Math.ceil(dist(a,b)/(this.data.cell*.25)));for(let i=0;i<=n;i++)if(!this.free([a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n]))return false;return true;}
  path(a,b){
    if(!this.free(a)||!this.free(b))return null;
    if(this.segment(a,b))return [copy(a),copy(b)];
    const d=this.data,start=this.index(a),end=this.index(b),queue=[start],prev=new Map([[start,-1]]);
    for(let k=0;k<queue.length&&!prev.has(end);k++){
      const i=queue[k],x=i%d.width,z=Math.floor(i/d.width);
      for(const [nx,nz] of [[x-1,z],[x+1,z],[x,z-1],[x,z+1]]){
        const j=nz*d.width+nx;
        if(nx<0||nx>=d.width||nz<0||nz>=d.height||d.blocked[j]||prev.has(j))continue;
        prev.set(j,i);queue.push(j);
      }
    }
    if(!prev.has(end))return null;
    const raw=[];for(let i=end;i!==-1;i=prev.get(i))raw.push(this.point(i));raw.reverse();raw.unshift(a);raw.push(b);
    const result=[copy(a)];let i=0;
    while(i<raw.length-1){let j=raw.length-1;while(j>i+1&&!this.segment(raw[i],raw[j]))j--;if(!this.segment(raw[i],raw[j]))return null;result.push(copy(raw[j]));i=j;}
    return result;
  }
}
export class Episode {
  constructor(navigation,config={},seed=1){this.nav=navigation;this.reset(config,seed);}
  reset(config={},seed=1){
    this.config={scenario:'tv',duration:120,resource:18,speed:.5,cooling:7,smokeDecay:9,effectiveness:1,reignite:false,...config};
    if(!['tv','stove'].includes(this.config.scenario))throw Error('unknown scenario');
    for(const k of ['duration','resource','speed','cooling','smokeDecay','effectiveness'])if(!Number.isFinite(this.config[k])||this.config[k]<=0)throw Error('invalid '+k);
    this.seed=seed>>>0;this.id=`episode-${this.config.scenario}-${this.seed}`;
    this.tick=0;this.remainder=0;this.pending=null;this.done=false;this.outcome=null;this.resources=this.config.resource;
    this.robot=copy(WAYPOINTS[this.config.scenario==='stove'?'kitchen':'start']);
    if(!this.nav.free(this.robot))throw Error('blocked start');
    this.heading=this.config.scenario==='stove'?0:Math.atan2(-(-4.43-this.robot[1]),4.25-this.robot[0]);this.dose=0;this.extinguishedAt=null;this.reignited=false;this.lastSuppression=null;this.observations=[];this.lastResult=null;
    this.commands=[];this.events=[];this.event('reset',{config:this.config,seed:this.seed});return this.state();
  }
  get time(){return this.tick*DT;}
  event(type,data={}){const e={sequence:this.events.length,tick:this.tick,simTime:this.time,type,...copy(data)};this.events.push(e);return e;}
  fields(){
    if(this.config.scenario==='stove')return {flame:0,smoke:0,heat:0,burner:this.time>=1?.65:0,sourceTime:Math.min(this.time,10)};
    const off=this.extinguishedAt!==null,age=off?this.time-this.extinguishedAt:0;
    const active=off?0:clamp((this.time-3.2)/2),smoke=clamp((this.time-.4)/3);
    return {flame:active*(1-clamp(this.dose/4)*.85),smoke:off?Math.exp(-age/this.config.smokeDecay):smoke,
      heat:off?Math.exp(-age/this.config.cooling):clamp(this.time/4),burner:0,
      sourceTime:Math.min(off?this.extinguishedAt:this.time,10)};
  }
  state(){return {id:this.id,tick:this.tick,simTime:this.time,robot:copy(this.robot),heading:this.heading,resources:this.resources,pending:copy(this.pending),done:this.done,outcome:copy(this.outcome),fields:this.fields(),extinguishedAt:this.extinguishedAt};}
  // This public packet omits scenario, heat, dose, flame and scoring truth.
  proprioception(){return {episodeId:this.id,tick:this.tick,simTime:this.time,robot:copy(this.robot),heading:this.heading,resources:this.resources,busy:!!this.pending,done:this.done,lastAction:copy(this.lastResult)};}
  command(action){
    if(this.done)return {ok:false,reason:'episode-ended'};
    if(this.pending)return {ok:false,reason:'busy'};
    const a=copy(action);this.commands.push({tick:this.tick,action:a});this.event('command',{action:a});
    const fail=reason=>{const result={ok:false,reason,action:a.type};this.lastResult=result;this.event('action-result',result);return result;};
    if(a.type==='moveTo'){
      if(!Object.hasOwn(WAYPOINTS,a.viewpoint))return fail('unknown-viewpoint');
      const path=this.nav.path(this.robot,WAYPOINTS[a.viewpoint]);if(!path)return fail('unreachable');
      this.pending={type:a.type,viewpoint:a.viewpoint,path,index:1};return {ok:true};
    }
    if(a.type==='wait'||a.type==='suppress'){
      if(!Number.isFinite(a.duration)||a.duration<=0||a.duration>60)return fail('invalid-duration');
      if(a.type==='suppress'&&!Object.hasOwn(TARGETS,a.target))return fail('unknown-target');
      if(a.type==='suppress'&&this.resources<=0)return fail('resource-exhausted');
      this.pending={...a,remaining:Math.ceil(a.duration/DT),effectiveTicks:0,used:0};return {ok:true};
    }
    if(a.type==='report'||a.type==='stop'){
      if(a.type==='report'&&!['controlled','normal','unresolved'].includes(a.conclusion))return fail('invalid-conclusion');
      this.finish(a.conclusion??'unresolved');return {ok:true};
    }
    return fail('unknown-action');
  }
  step(){
    if(this.done)return;
    this.tick++;
    const p=this.pending;
    if(p?.type==='moveTo'){
      let budget=this.config.speed*DT;
      while(budget>1e-10&&p.index<p.path.length){
        const dest=p.path[p.index],distance=dist(this.robot,dest),fraction=distance?Math.min(1,budget/distance):1;
        this.heading=Math.atan2(-(dest[1]-this.robot[1]),dest[0]-this.robot[0]);
        this.robot=[this.robot[0]+(dest[0]-this.robot[0])*fraction,this.robot[1]+(dest[1]-this.robot[1])*fraction];
        budget-=distance*fraction;if(fraction===1)p.index++;
      }
      if(p.index===p.path.length){this.heading=Math.atan2(-(-4.43-this.robot[1]),4.25-this.robot[0]);this.complete({ok:true,reason:'arrived'});}
    }else if(p){
      if(p.type==='suppress'){
        const use=Math.min(DT,this.resources);this.resources=Math.max(0,this.resources-use);p.used+=use;
        // Abstract reachable work zone; no claim of spray/occlusion physics.
        const inZone=dist(this.robot,WAYPOINTS.operate)<=.22;
        if(p.target==='tv'&&inZone&&this.config.scenario==='tv'&&this.time>=3.2&&use>0){
          this.dose+=use*this.config.effectiveness*(.95+(this.seed%11)/100);p.effectiveTicks++;
          if(this.dose>=4&&this.extinguishedAt===null){this.extinguishedAt=this.time;this.event('source-suppressed');}
        }
      }
      p.remaining--;
      if(p.remaining<=0){
        if(p.type==='suppress'){this.lastSuppression=this.time;this.complete({ok:p.effectiveTicks>0,reason:p.effectiveTicks>0?'skill-applied':'no-effect',used:p.used});}
        else this.complete({ok:true,reason:'wait-complete'});
      }
    }
    if(this.config.reignite&&!this.reignited&&this.extinguishedAt!==null&&this.time-this.extinguishedAt>=6){this.extinguishedAt=null;this.dose=0;this.reignited=true;this.event('source-reignited');}
    if(this.time>=this.config.duration)this.finish('timeout');
  }
  complete(result){this.lastResult={...result,action:this.pending.type};this.event('action-result',this.lastResult);this.pending=null;}
  advance(seconds,{stopAtActionEnd=false}={}){
    if(!Number.isFinite(seconds)||seconds<0)throw Error('invalid elapsed time');
    this.remainder+=seconds;
    while(this.remainder+1e-9>=DT&&!this.done){this.remainder-=DT;this.step();if(stopAtActionEnd&&!this.pending){this.remainder=0;break;}}
    if(this.done)this.remainder=0;
  }
  recordObservation(packets){
    for(const p of packets)if(p.tick!==this.tick||p.simTime!==this.time||p.episodeId!==this.id)throw Error('stale observation');
    this.observations.push(...copy(packets));this.event('observe',{sensorIds:packets.map(p=>p.sensorId),observationIndices:packets.map((_,i)=>this.observations.length-packets.length+i)});
  }
  finish(conclusion){
    const f=this.fields();
    const recent=this.observations.filter(o=>o.sensorId==='robot-thermal'&&o.tick>=this.tick-200&&o.valid&&o.cues?.tv?.visible);
    const verified=recent.some(a=>recent.some(b=>b.tick-a.tick>=40&&a.cues.tv.hotFraction<.015&&b.cues.tv.hotFraction<.015));
    const truthControlled=this.config.scenario==='tv'&&this.extinguishedAt!==null&&f.heat<.18;
    const normalObservations=this.observations.filter(o=>o.sensorId==='fixed-rgb'&&o.valid&&o.cues?.stove?.visible&&o.cues.stove.blueChangeFraction>.0005);
    const normalVerified=normalObservations.some(a=>normalObservations.some(b=>b.tick-a.tick>=40));
    const success=(conclusion==='normal'&&this.config.scenario==='stove'&&this.resources===this.config.resource&&normalVerified)||(conclusion==='controlled'&&truthControlled&&verified);
    this.outcome={conclusion,success,truthControlled,verified,normalVerified,elapsed:this.time,resourceUsed:this.config.resource-this.resources};
    this.done=true;this.pending=null;this.event('finish',{outcome:this.outcome});
  }
  export(){return {schema:'fire-episode-v1',config:copy(this.config),seed:this.seed,navigationSourceSha256:this.nav.data.sourceSha256,commands:copy(this.commands),events:copy(this.events),observations:copy(this.observations),final:this.state(),scope:'Abstract task transitions and kinematic motion; synthetic relative thermal; no calibrated firefighting physics.'};}
}
// Replay physical/action state from the command stream. Sensor packets are stored evidence.
export function replay(log,navigation){
  if(log.navigationSourceSha256!==navigation.data.sourceSha256)throw Error('navigation asset mismatch');
  const e=new Episode(navigation,log.config,log.seed);
  // Preserve within-tick order: evidence captured after a report cannot justify it.
  for(const event of log.events){
    while(e.tick<event.tick&&!e.done)e.step();
    if(e.tick!==event.tick)throw Error('event after ended world');
    if(event.type==='command')e.command(event.action);
    if(event.type==='observe')e.recordObservation(event.observationIndices.map(i=>log.observations[i]));
  }
  while(e.tick<log.final.tick&&!e.done)e.step();
  return e;
}
