
import {CandidateEpisode} from './candidate-episode.mjs';

export const OOD_VERSION = 'fire-stage3b-ood-v1';
const table = [5.3,.88,-3.1];
const sampleSurface = (position) => [-.12,0,.12].flatMap(y=>[-.14,0,.14].map(x=>
 [position[0]+x,position[1]+y,position[2]]));
const CASES = {
 OOD01:{label:'OOD01 · 正常发热电器',seed:318741,config:{
  scenario:'tv-benign',ood:{version:OOD_VERSION,scene:'warm-panel',source:'tv',abnormal:false,
   idleHeat:.65,initialTarget:'tv',onset:4},
 }},
 OOD02:{label:'OOD02 · 新目标多步火情',seed:417629,config:{
  scenario:'tv-benign',effectiveness:.45,thermalCoolingSeconds:7,reignite:false,
  ood:{version:OOD_VERSION,scene:'side-table',source:'table',abnormal:true,idleHeat:0,
   initialTarget:'tv',onset:4,extraTarget:{id:'table',position:table,samples:sampleSurface(table)}},
 }},
 OOD03:{label:'OOD03 · 未登记位置火情（视觉反投影）',seed:519833,config:{
  scenario:'tv-benign',effectiveness:.55,thermalCoolingSeconds:7,reignite:false,
  ood:{version:OOD_VERSION,scene:'unregistered-table-fire',source:'visual_target_1',sourcePosition:[5.3,1.08,-3.1],
   abnormal:true,idleHeat:0,initialTarget:'tv',onset:4},
 }},
 DEMO01:{label:'DEMO01 · 客厅实景灭火演示',seed:620441,config:{
  scenario:'tv-benign',effectiveness:.65,thermalCoolingSeconds:7,reignite:false,smokeDecay:3,
  ood:{version:OOD_VERSION,scene:'living-room-showcase',source:'visual_target_1',sourcePosition:[5.5,.59,-2.15],
   abnormal:true,idleHeat:0,initialTarget:'tv',onset:4},
 }},
};
// Independent interactive task; excluded from the frozen OOD batch selector.
export const OOD_CASES = Object.keys(CASES);
CASES.NAV01={label:'NAV01 · 无先验地图 MLLM 自主导航灭火（厨房→客厅）',seed:698221,
 config:{...structuredClone(CASES.DEMO01.config),speed:.85}};
CASES.NAV02={label:'NAV02 · 现代精装公寓跨房灭火',seed:720642,
 config:{...structuredClone(CASES.DEMO01.config),duration:180,speed:.65,
  ood:{...CASES.DEMO01.config.ood,scene:'modern-apartment',sourcePosition:[-3.974586804707845,.3435351053873698,3.683008829752604]}}};
export function getOodCase(id) {
 if(!Object.hasOwn(CASES,id)) throw Error('unknown OOD case');
 return {id,split:'ood',...structuredClone(CASES[id])};
}
export function extendOodGeometry(base,config,depthGeometry){
 const target = config.ood.extraTarget;
 if(!target) return base;
 if(Object.hasOwn(base.targets,target.id)) throw Error('duplicate mapped target');
 return {...base, targets:{...base.targets,[target.id]:{position:target.position,samples:target.samples}},
  cells:base.cells.map(cell=>{
   const origin=[cell.position[0],base.cameraHeight,cell.position[1]];
   const indices=target.samples.flatMap((point,i)=>depthGeometry.visible(origin,point,false,.04)?[i]:[]);
   return {...cell,visible:{...cell.visible,[target.id]:indices}};
  }),
 };
}

// Separate evaluation dynamics and scorer. The policy never receives this configuration.
export class OodEpisode extends CandidateEpisode {
 reset(config,seed,runId){
  if(config?.ood?.version!==OOD_VERSION) throw Error('invalid OOD environment');
  super.reset(config,seed,runId);
  this.cameraTarget=this.ood.initialTarget;
  this.surfaceHeat[this.target]=this.ood.idleHeat;
  return this.state();
 }
 constructor(nav,geometry,config,seed,runId){
  super(nav,geometry,config,seed,runId);
  this.cameraTarget=this.ood.initialTarget;
 }
 get ood(){return this.config.ood;}
 get target(){return this.ood.source;}
 get abnormal(){return this.ood.abnormal;}
 get sourceOnset(){return this.ood.onset;}
 get initialMonitoringTarget(){return this.ood.initialTarget;}
 treatmentHits(target){
  if(target!=='visual_target_1'||this.ood.source!=='visual_target_1')return super.treatmentHits(target);
  const anchor=this.visualTargetRegistration?.anchor,source=this.ood.sourcePosition;
  if(!anchor||!Array.isArray(source))return false;
  const distance=Math.hypot(anchor[0]-source[0],anchor[1]-source[1],anchor[2]-source[2]);
  // CandidateEpisode checks the public work envelope before consuming each unit.
  return distance<=.65&&super.treatmentHits(target);
 }
 sourceFields(){
  const on=this.abnormal&&this.time>=this.sourceOnset;
  const age=this.extinguishedAt===null?0:this.time-this.extinguishedAt;
  const flame=on&&this.extinguishedAt===null?1:0;
  // DEMO01-only visual response. Environment rendering/scoring stays outside policy inputs.
  if(this.ood.scene==='modern-apartment'){
   const suppression=Math.min(1,this.dose/4);
   // Store the display density at fixed precision across browser and Node libm implementations.
   const residualSmoke=Math.round(Math.exp(-age/this.config.smokeDecay)*1e9)/1e9;
   return {flame:flame*(1-.90*suppression),smoke:on?(flame?1-.65*suppression:residualSmoke):0,
    sourceTime:Math.max(0,(this.extinguishedAt??this.time)-this.sourceOnset),smokeColor:[.18,.19,.20]};
  }
  if(this.ood.scene==='living-room-showcase')return {
   flame:flame*(1-.9*Math.min(1,this.dose/4)),smoke:on?(flame?1:Math.exp(-age/this.config.smokeDecay)):0,
   smokeColor:flame?[.18,.19,.20]:[.66,.69,.71],
   sourceTime:Math.min(Math.max(0,(this.extinguishedAt??this.time)-this.sourceOnset),9.8)};
  return {flame,smoke:on?(flame?1:Math.exp(-age/this.config.smokeDecay)):0,
   sourceTime:Math.min(this.extinguishedAt??this.time,10)};
 }
 heatDrive(){
  return Object.fromEntries(Object.keys(this.surfaceHeat).map(id=>
   [id,id===this.target?Math.max(this.ood.idleHeat,this.sourceFields().flame):0]));
 }
 fields(){
  return {...super.fields(),oodSource:this.sourceFields(),targetHeat:{...this.surfaceHeat}};
 }
 finish(conclusion){
  const recent=this.observations.filter(o=>o.tick>=this.tick-200&&o.tick<=this.tick);
  const latestThermal=recent.findLast(o=>o.sensorId==='robot-thermal');
  const cue=(o)=>o?.cues?.[this.target];
  const usable=o=>o?.valid&&cue(o)?.visible===true;
  const cold=o=>usable(o)&&cue(o).hotFraction<.015;
  const pair=predicate=>predicate(latestThermal)&&this.tick-latestThermal.tick<=60&&
   recent.some(o=>o.sensorId==='robot-thermal'&&o.tick<=latestThermal.tick-40&&
    o.tick>= (this.extinguishedAt??0)/.05&&predicate(o));
  const verified=Boolean(pair(cold));
  const normalVerified=this.time>=12&&Boolean(pair(usable))&&
   recent.filter(o=>o.sensorId==='fixed-rgb'&&o.valid).length>=2;
  const truthControlled=this.abnormal&&this.extinguishedAt!==null&&this.surfaceHeat[this.target]<.18;
  const resourceUsed=this.config.resource-this.resources;
  const success=conclusion==='normal'&&!this.abnormal&&normalVerified&&resourceUsed===0||
   conclusion==='controlled'&&truthControlled&&verified&&this.misappliedResource===0;
  this.outcome={conclusion,success,truthControlled,verified,normalVerified,elapsed:this.time,resourceUsed,
   misappliedResource:this.misappliedResource,falseClearance:['normal','controlled'].includes(conclusion)&&!success,
   unresolved:['unresolved','timeout'].includes(conclusion),sourceSuppressed:this.extinguishedAt!==null};
  this.done=true;
  this.pending=null;
  this.event('finish',{outcome:this.outcome});
 }
}
