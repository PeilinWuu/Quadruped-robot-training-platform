import {CandidateEpisode} from './candidate-episode.mjs';
import {DT} from './episode-v2.mjs';
import {validateVisualAction} from './visual-protocol.mjs';
import {resolveVisualMove} from './visual-geometry.mjs';
export const MAX_VISUAL_ACTION_AGE_TICKS=400;

export class VisualEpisode extends CandidateEpisode{
 constructor(nav,geometry,depthGeometry,config={},seed=1,runId='visual-run'){
  super(nav,geometry,config,seed,runId);this.depthGeometry=depthGeometry;
  if(depthGeometry.meta.sourceSha256!==nav.data.sourceSha256)throw Error('visual geometry/navigation mismatch');
 }
 reset(config={},seed=1,runId='visual-run'){
  super.reset(config,seed,runId);this.lookAt=[this.robot[0]+Math.cos(this.heading),.5,this.robot[1]-Math.sin(this.heading)];this.visualObservation=null;this.lastGrounding=null;return this.state();
 }
 state(){const out=super.state();delete out.cameraTarget;return {...out,navigationMode:'image-grounded',lookAt:this.lookAt??null,lastGrounding:this.lastGrounding??null};}
 proprioception(){const out=super.proprioception();delete out.cameraTarget;return out;}
 candidates(){throw Error('image navigation does not generate semantic candidates');}
 recordObservation(packets){
  super.recordObservation(packets);
  this.visualObservation={id:`${this.id}:${this.tick}:${this.observations.length}`,tick:this.tick,packets:structuredClone(packets)};
 }
 navigationArrived(p){this.lookAt=[...p.grounding.lookAt];this.heading=Math.atan2(-(this.lookAt[2]-this.robot[1]),this.lookAt[0]-this.robot[0]);}
 canSuppress(target){
  const info=this.geometry.targets[target],range=info?Math.hypot(this.robot[0]-info.position[0],this.robot[1]-info.position[2]):Infinity;
  if(!this.nav.free(this.robot)||range<.8||range>1.6)return {ok:false,reason:'outside-work-range'};
  const origin=[this.robot[0],.5,this.robot[1]],visible=info.samples.filter(p=>this.depthGeometry.visible(origin,p,this.screenPresent)).length/info.samples.length;
  return visible>=2/9?{ok:true,reason:'geometry-eligible'}:{ok:false,reason:'work-line-of-sight-unavailable'};
 }
 command(action){
  if(this.done)return {ok:false,reason:'episode-ended'};if(this.pending)return {ok:false,reason:'busy'};
  const a=structuredClone(action);this.commands.push({tick:this.tick,action:a});this.event('command',{action:a});
  const fail=reason=>{this.lastResult={ok:false,reason,action:a?.type??'invalid'};this.event('action-result',this.lastResult);return structuredClone(this.lastResult);};
  if(a?.type==='visualMove'&&this.visualObservation&&this.tick-this.visualObservation.tick>MAX_VISUAL_ACTION_AGE_TICKS)return fail('stale-visual-frame');
  const invalid=validateVisualAction(a,this.visualObservation?{...this.visualObservation,currentTick:this.visualObservation.tick}:undefined);if(invalid)return fail(invalid);
  if(a.type==='visualMove'){
   if(!this.visualObservation)return fail('no-current-observation');
   const grounding=resolveVisualMove({action:a,packets:this.visualObservation.packets,robot:this.robot,nav:this.nav,geometry:this.depthGeometry,screenPresent:this.screenPresent});
   grounding.sourceAgeSeconds=Number(((this.tick-this.visualObservation.tick)*.05).toFixed(3));
   this.lastGrounding=structuredClone(grounding);this.event('visual-grounding',{action:a,grounding});if(!grounding.ok)return fail(grounding.reason);
   this.pending={...a,type:'moveTo',publicType:'visualMove',path:grounding.path,index:1,grounding};return {ok:true};
  }
  if(a.type==='wait'||a.type==='suppress'){
   if(a.type==='suppress'){if(this.resources<1e-9)return fail('resource-exhausted');const eligible=this.canSuppress(a.target);if(!eligible.ok)return fail(eligible.reason);}
   this.pending={...a,remaining:Math.ceil(a.duration/DT),used:0};return {ok:true};
  }
  this.lastResult={ok:true,reason:'report-recorded',action:a.type};this.finish(a.conclusion??'unresolved');return {ok:true};
 }
 complete(result){
  const visual=this.pending?.publicType==='visualMove',stationary=visual&&this.pending.grounding.pathLength<.01;
  this.lastResult={...result,reason:stationary?'reoriented-at-current-stop':result.reason,action:visual?'visualMove':this.pending.type};this.event('action-result',this.lastResult);this.pending=null;
 }
 export(){return {...super.export(),schema:'fire-episode-visual-v1',visualGeometrySha256:this.depthGeometry.meta.sha256,
  scope:'Image-grounded destination proposal; simulated static mesh depth and full known navigation grid. Known target coordinates remain only in abstract suppression/evaluation. No learned mapping or navigation training.'};}
}
export function replayVisual(log,nav,geometry,depthGeometry){
 if(log.schema!=='fire-episode-visual-v1'||log.navigationSourceSha256!==nav.data.sourceSha256||log.visualGeometrySha256!==depthGeometry.meta.sha256||JSON.stringify(log.candidateGeometry)!==JSON.stringify(geometry))throw Error('visual replay geometry mismatch');
 const e=new VisualEpisode(nav,geometry,depthGeometry,log.config,log.seed,log.runId);
 for(const event of log.events){
  if(!['command','decision-delay','observe','task-cancelled'].includes(event.type))continue;
  while(e.tick<event.tick&&!e.done)e.step();if(e.tick!==event.tick)throw Error('visual replay time mismatch');
  if(event.type==='command')e.command(event.action);
  if(event.type==='decision-delay')e.elapse(event.seconds);
  if(event.type==='task-cancelled')e.cancelPending(event.reason);
  if(event.type==='observe')e.recordObservation(event.observationIndices.map(i=>log.observations[i]));
 }
 while(e.tick<log.final.tick&&!e.done)e.step();
 if(JSON.stringify(e.commands)!==JSON.stringify(log.commands)||JSON.stringify(e.events.filter(e=>e.type==='visual-grounding'))!==JSON.stringify(log.events.filter(e=>e.type==='visual-grounding')))throw Error('visual grounding replay mismatch');
 if(JSON.stringify(e.events)!==JSON.stringify(log.events))throw Error('visual execution event replay mismatch');
 return e;
}
