// Executor-only simulated depth. No object names, candidate table or fire state.
import {SCREEN} from './candidate-planner.mjs';
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const d=Math.hypot(...a);if(d<1e-10)throw Error('degenerate-camera');return a.map(v=>v/d);};
function boxHit(origin,direction,lower,upper,limit){
 let lo=0,hi=limit;
 for(let i=0;i<3;i++){
  if(Math.abs(direction[i])<1e-12){if(origin[i]<lower[i]||origin[i]>upper[i])return null;continue;}
  const a=(lower[i]-origin[i])/direction[i],b=(upper[i]-origin[i])/direction[i];lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
  if(lo>hi)return null;
 }
 return lo;
}
export function cameraRay(packet,point){
 const forward=unit(sub(packet.pose.target,packet.pose.position)),right=unit(cross(forward,[0,1,0])),up=cross(right,forward);
 const tangent=Math.tan(packet.fov*Math.PI/360),x=(2*point[0]-1)*tangent*packet.width/packet.height,y=(1-2*point[1])*tangent;
 return {origin:[...packet.pose.position],direction:unit(forward.map((v,i)=>v+x*right[i]+y*up[i]))};
}
export class VisualGeometry{
 constructor(buffer,metadata){
  const h=new Uint32Array(buffer,0,4);if(h[0]!==0x31525646||h[3]!==1||buffer.byteLength!==16+h[1]*36+h[2]*40)throw Error('invalid visual geometry');
  this.meta=metadata;this.triangles=new Float32Array(buffer,16,h[1]*9);this.bounds=new Float32Array(buffer,16+h[1]*36);this.nodes=new Uint32Array(buffer,16+h[1]*36);
 }
 raycast(origin,direction,{screenPresent=false,near=.025,far=25}={}){
  let best=null,limit=far;const stack=[0],t=this.triangles;
  if(screenPresent){const d=boxHit(origin,direction,SCREEN.min,SCREEN.max,far);if(d!==null&&d>=near){limit=d;best={distance:d,normal:[1,0,0],surface:'runtime-occluder'};}}
  while(stack.length){
   const n=stack.pop()*10;
   if(boxHit(origin,direction,this.bounds.subarray(n,n+3),this.bounds.subarray(n+3,n+6),limit)===null)continue;
   const count=this.nodes[n+9];if(!count){stack.push(this.nodes[n+6],this.nodes[n+7]);continue;}
   for(let id=this.nodes[n+8];id<this.nodes[n+8]+count;id++){
    const k=id*9,a=t.subarray(k,k+3),e1=sub(t.subarray(k+3,k+6),a),e2=sub(t.subarray(k+6,k+9),a),p=cross(direction,e2),det=dot(e1,p);
    if(Math.abs(det)<1e-10)continue;
    const s=sub(origin,a),u=dot(s,p)/det;if(u<0||u>1)continue;
    const q=cross(s,e1),v=dot(direction,q)/det;if(v<0||u+v>1)continue;
    const d=dot(e2,q)/det;if(d<near||d>=limit)continue;
    limit=d;best={distance:d,normal:unit(cross(e1,e2)),surface:'static-mesh',triangle:id};
   }
  }
  return best?{...best,position:origin.map((v,i)=>v+best.distance*direction[i])}:null;
 }
 depth(packet,point,screenPresent){const ray=cameraRay(packet,point);return this.raycast(ray.origin,ray.direction,{screenPresent,near:packet.near,far:packet.far});}
 visible(origin,target,screenPresent,tolerance=.15){
  const delta=sub(target,origin),range=Math.hypot(...delta);if(range<.03)return true;
  const hit=this.raycast(origin,unit(delta),{screenPresent,far:range});return !hit||hit.distance>=range-tolerance;
 }
}

export const VISUAL_LIMITS={maxSnap:.45,maxPath:6,maxDepth:12,minFloorHeight:-.15,maxFloorHeight:.15,minFloorNormal:.85};
export function groundPixel(packet,point,geometry,screenPresent,{floor=false}={}){
 if(!packet?.valid)return {ok:false,reason:'sensor-unavailable'};
 const center=geometry.depth(packet,point,screenPresent);if(!center)return {ok:false,reason:'no-surface-depth'};
 if(center.distance>VISUAL_LIMITS.maxDepth)return {ok:false,reason:'depth-out-of-range'};
 // The center pixel is the anchor. A 3x3 patch checks depth edges; it never silently selects a different surface.
 let stable=0;
 for(const dx of [-2,0,2])for(const dy of [-2,0,2]){
  const uv=[point[0]+dx/packet.width,point[1]+dy/packet.height];if(uv.some(v=>v<0||v>1))continue;
  const h=geometry.depth(packet,uv,screenPresent);if(h&&Math.abs(h.distance-center.distance)<.25)stable++;
 }
 if(stable<5)return {ok:false,reason:'unstable-depth-edge'};
 if(floor&&(Math.abs(center.normal[1])<VISUAL_LIMITS.minFloorNormal||center.position[1]<VISUAL_LIMITS.minFloorHeight||center.position[1]>VISUAL_LIMITS.maxFloorHeight))return {ok:false,reason:'destination-not-floor',anchor:center.position};
 return {ok:true,anchor:center.position,depth:center.distance,stableSamples:stable,surface:center.surface};
}
export function resolveVisualMove({action,packets,robot,nav,geometry,screenPresent}){
 const packet=packets.find(p=>p.sensorId===action.sensorId),goal=groundPixel(packet,action.point,geometry,screenPresent,{floor:true});
 if(!goal.ok)return goal;
 const floor=[goal.anchor[0],goal.anchor[2]],d=nav.data,pool=[];
 // Local snapping follows the proposed image point; it is unrelated to semantic targets or the old sampled poses.
 const index=nav.index(floor);if(index<0)return {ok:false,reason:'outside-navigation-map',anchor:goal.anchor};
 const cx=index%d.width,cz=Math.floor(index/d.width),radius=Math.ceil(VISUAL_LIMITS.maxSnap/d.cell);
 for(let z=Math.max(0,cz-radius);z<=Math.min(d.height-1,cz+radius);z++)for(let x=Math.max(0,cx-radius);x<=Math.min(d.width-1,cx+radius);x++){
  const i=z*d.width+x;if(d.blocked[i])continue;const position=nav.point(i),snap=Math.hypot(position[0]-floor[0],position[1]-floor[1]);
  if(snap>VISUAL_LIMITS.maxSnap)continue;
  // A wall must not be crossed by a local snap even if a long route exists around it.
  if(!geometry.visible([position[0],.18,position[1]],[floor[0],.18,floor[1]],screenPresent,.02))continue;
  pool.push({position,snap,index:i});
 }
 pool.sort((a,b)=>a.snap-b.snap||a.index-b.index);
 let selected=null;
 for(const c of pool){const path=nav.path(robot,c.position);if(!path)continue;const pathLength=path.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-path[i][0],p[1]-path[i][1]),0);
  if(pathLength>VISUAL_LIMITS.maxPath)continue;selected={...c,path,pathLength};break;}
 if(!selected)return {ok:false,reason:'no-reachable-local-stop',anchor:goal.anchor,localFreeCells:pool.length};
 let suspectedFire=null;
 if(action.suspectedFire){const p=packets.find(p=>p.sensorId===action.suspectedFire.sensorId);suspectedFire=groundPixel(p,action.suspectedFire.point,geometry,screenPresent);}
 // A fire hypothesis is a model-selected surface proxy, never a verified fire position.
 let lookAt=suspectedFire?.ok?suspectedFire.anchor:[goal.anchor[0],.5,goal.anchor[2]];
 if(Math.hypot(lookAt[0]-selected.position[0],lookAt[2]-selected.position[1])<.15){
  const ray=cameraRay(packet,action.point).direction;lookAt=[selected.position[0]+ray[0],.5,selected.position[1]+ray[2]];
 }
 return {ok:true,reason:'visual-goal-resolved',observationId:action.observationId,sensorId:action.sensorId,point:action.point,
  anchor:goal.anchor,depth:goal.depth,stableSamples:goal.stableSamples,suspectedFire,lookAt,...selected,
  dependencies:{depth:'simulated-opaque-mesh',localization:'simulator-pose',navigation:'precomputed-full-grid',fireHypothesis:'unverified'}};
}
