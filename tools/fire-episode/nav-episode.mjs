import {OodEpisode,getOodCase} from './ood-suite.mjs';
import {OnlineDepthMapper} from './online-mapper.mjs';
import {visualTargetRegistration} from './visual-geometry.mjs';
import {WAYPOINTS} from './episode-v1.mjs';

export class NavEpisode extends OodEpisode{
 // The existing kitchen spawn is the only authored pose. No waypoints are used for paths.
 get startPosition(){return this.ood.scene==='modern-apartment'?[10.7,.25]:super.startPosition;}
 get kitchen(){return true;}
 step(){
  super.step();
  this.nav.recordTrail(this.robot);
 }
 navigationArrived(p){if(!p.exploration)super.navigationArrived(p);}
 integrate(scan){
  this.nav.integrateDepthScan(scan);
  const {pose,fov,width,height,maxRange,depth}=scan;
  this.event('nav-scan',{scan:{pose,fov,width,height,maxRange,depth:Array.from(depth)}});
  this.catalogCache=null;
 }
 command(action){
  if(action.type!=='nav-checkpoint'&&action.type!=='nav-turn')return super.command(action);
  if(this.done||this.pending||this.visualTargetRegistration)return {ok:false,reason:'navigation-ended'};
  this.commands.push({tick:this.tick,action:structuredClone(action)});this.event('command',{action});
  if(action.type==='nav-turn'){
   this.heading+=action.degrees*Math.PI/180;return this.lastResult={ok:true,reason:'turned'};
  }
  const path=this.nav.planExploredPath(this.robot,action.to);
  if(!path||Math.hypot(...path.at(-1).map((v,i)=>v-this.robot[i]))<.08)
   return this.lastResult={ok:false,reason:path?'no-progress':'blocked'};
  this.pending={type:'moveTo',exploration:true,path,index:1};
  return {ok:true};
 }
 mapTarget(anchor){
  const id='visual_target_1',cells=[],{width,blocked}=this.nav.data;
  for(let i=0;i<blocked.length;i++){
   if(blocked[i]||((i%width)%4||Math.floor(i/width)%4)&&i!==this.nav.index(this.robot))continue;
   const position=this.nav.point(i);
   if(Math.hypot(position[0]-anchor[0],position[1]-anchor[2])<=3.2)cells.push({index:i,position,visible:{}});
  }
  this.geometry={...this.geometry,cells};
  const registration=visualTargetRegistration({anchor,geometry:this.geometry,depthGeometry:{visible:(a,b)=>this.nav.knownLine(a,b)}});
  this.event('nav-handoff',{anchor});this.registerVisualTarget(registration);
  this.nav.fireAnchor=[...anchor];this.cameraTarget=id;
 }
}
export function createNavEpisode(runId,caseId='NAV01'){
 if(!['NAV01','NAV02'].includes(caseId))throw Error('unknown navigation scene');
 const {seed,config}=getOodCase(caseId),modern=caseId==='NAV02',origin=modern?[10.7,.25]:WAYPOINTS.kitchen;
 const mapper=new OnlineDepthMapper({origin,...(modern?{size:1024,floorRange:[-.14,.08]}:{})});
 mapper.footprint(origin);
 return new NavEpisode(mapper,{sourceSha256:mapper.data.sourceSha256,targets:{},cells:[],cameraHeight:.5},config,seed,runId);
}
export function replayNav(log){
 const e=createNavEpisode(log.runId,log.config?.ood?.scene==='modern-apartment'?'NAV02':'NAV01');
 for(const event of log.events){
  if(!['nav-scan','nav-handoff','command','decision-delay','observe','task-cancelled'].includes(event.type))continue;
  while(e.tick<event.tick&&!e.done)e.step();
  if(e.tick!==event.tick)throw Error('NAV replay tick mismatch');
  if(event.type==='nav-scan')e.integrate(event.scan);
  if(event.type==='nav-handoff')e.mapTarget(event.anchor);
  if(event.type==='command')e.command(event.action);
  if(event.type==='decision-delay')e.elapse(event.seconds);
  if(event.type==='task-cancelled')e.cancelPending(event.reason);
  if(event.type==='observe')e.recordObservation(event.observationIndices.map(i=>log.observations[i]));
 }
 while(e.tick<log.final.tick&&!e.done)e.step();
 return e;
}

