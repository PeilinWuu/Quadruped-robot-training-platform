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
 raycast(origin,direction,{screenPresent=false,near=.025,far=25,opaqueBoxes=[]}={}){
  let best=null,limit=far;const stack=[0],t=this.triangles;
  if(screenPresent){const d=boxHit(origin,direction,SCREEN.min,SCREEN.max,far);if(d!==null&&d>=near){limit=d;best={distance:d,normal:[1,0,0],surface:'runtime-occluder'};}}
  for(const box of opaqueBoxes){const d=boxHit(origin,direction,box.min,box.max,limit);if(d!==null&&d>=near&&d<limit){limit=d;best={distance:d,normal:[0,1,0],surface:'opaque-furniture'};}}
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
 depth(packet,point,screenPresent,{opaqueBoxes=[]}={}){const ray=cameraRay(packet,point);return this.raycast(ray.origin,ray.direction,{screenPresent,near:packet.near,far:packet.far,opaqueBoxes});}
 visible(origin,target,screenPresent,tolerance=.15,{opaqueBoxes=[]}={}){
  const delta=sub(target,origin),range=Math.hypot(...delta);if(range<.03)return true;
  const hit=this.raycast(origin,unit(delta),{screenPresent,far:range,opaqueBoxes});return !hit||hit.distance>=range-tolerance;
 }
}

export function visualTargetRegistration({id='visual_target_1',anchor,geometry,depthGeometry,opaqueBoxes=[]}){
 if(!Array.isArray(anchor)||anchor.length!==3||!anchor.every(Number.isFinite))throw Error('invalid visual target anchor');
 // Test visibility of the volume above the support. Keep the actual depth hit
 // as the aim point. Rotated rings sample each height from three sides.
 const samples=[.08,.16,.24].flatMap((height,layer)=>[0,1,2].map(side=>{
  const angle=(side/3+layer/9)*2*Math.PI;
  return [anchor[0]+.10*Math.cos(angle),anchor[1]+height,anchor[2]+.10*Math.sin(angle)];
 }));
 const visibleByCell=geometry.cells.map(cell=>{
  const origin=[cell.position[0],geometry.cameraHeight,cell.position[1]];
  return samples.flatMap((point,index)=>depthGeometry.visible(origin,point,false,.04,{opaqueBoxes})?[index]:[]);
 });
 return {id,anchor:[...anchor],samples,visibleByCell};
}

export const VISUAL_LIMITS={maxSnap:.45,maxPath:6,maxDepth:12,minFloorHeight:-.15,maxFloorHeight:.15,minFloorNormal:.85};
export function groundPixel(packet,point,geometry,screenPresent,{floor=false,opaqueBoxes=[]}={}){
 if(!packet?.valid)return {ok:false,reason:'sensor-unavailable'};
 const center=geometry.depth(packet,point,screenPresent,{opaqueBoxes});if(!center)return {ok:false,reason:'no-surface-depth'};
 if(center.distance>VISUAL_LIMITS.maxDepth)return {ok:false,reason:'depth-out-of-range'};
 // The center pixel is the anchor. A 3x3 patch checks depth edges; it never silently selects a different surface.
 let stable=0;
 for(const dx of [-2,0,2])for(const dy of [-2,0,2]){
  const uv=[point[0]+dx/packet.width,point[1]+dy/packet.height];if(uv.some(v=>v<0||v>1))continue;
  const h=geometry.depth(packet,uv,screenPresent,{opaqueBoxes});if(h&&Math.abs(h.distance-center.distance)<.25)stable++;
 }
 if(stable<5)return {ok:false,reason:'unstable-depth-edge'};
 if(floor&&(Math.abs(center.normal[1])<VISUAL_LIMITS.minFloorNormal||center.position[1]<VISUAL_LIMITS.minFloorHeight||center.position[1]>VISUAL_LIMITS.maxFloorHeight))return {ok:false,reason:'destination-not-floor',anchor:center.position};
 return {ok:true,anchor:center.position,depth:center.distance,stableSamples:stable,surface:center.surface};
}

// An emissive plume is transparent to the depth pass. Use only the connected
// RGB change at the commanded pixel to estimate its footprint on opaque geometry.
export function groundVisualDirective(packet,point,geometry,screenPresent,{opaqueBoxes=[],pixels,reference,seedRadiusPixels=4}={}){
 const project=uv=>groundPixel(packet,uv,geometry,screenPresent,{opaqueBoxes});
 const direct=project(point),{width:w,height:h}=packet;
 if(!pixels||!reference||pixels.length!==4*w*h||reference.length!==pixels.length)return direct;
 const x0=Math.round(point[0]*(w-1)),y0=Math.round(point[1]*(h-1));
 function warmChange(i){
  const j=i*4,r=pixels[j],g=pixels[j+1],b=pixels[j+2];
  return r>140&&r>1.12*g&&g>1.15*b&&Math.abs(r-reference[j])+Math.abs(g-reference[j+1])+Math.abs(b-reference[j+2])>65;
 }
 let seed=-1,best=Infinity;
 // Optional rendered-demo tolerance for coarse normalized clicks. The search
 // remains local (at most 2% of the shorter image edge), image-only and requires
 // a changed warm component plus a stable foreground support. Default is frozen.
 const radius=Number.isFinite(seedRadiusPixels)?Math.max(4,Math.min(Math.round(seedRadiusPixels),Math.ceil(Math.min(w,h)*.02))):4;
 for(let y=Math.max(0,y0-radius);y<=Math.min(h-1,y0+radius);y++)for(let x=Math.max(0,x0-radius);x<=Math.min(w-1,x0+radius);x++){
  const d=(x-x0)**2+(y-y0)**2;
  if(d<best&&warmChange(y*w+x)){best=d;seed=y*w+x;}
 }
 if(seed<0)return direct;
 const seen=new Set([seed]),queue=[seed];
 let bottom=0,left=w,right=0;
 for(let k=0;k<queue.length;k++){
  const i=queue[k],x=i%w,y=Math.floor(i/w);
  bottom=Math.max(bottom,y);left=Math.min(left,x);right=Math.max(right,x);
  for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,i-w,i+w]){
   if(j>=0&&j<w*h&&!seen.has(j)&&warmChange(j)){seen.add(j);queue.push(j);}
  }
  if(queue.length>w*h*.05)return direct;
 }
 if(queue.length<9||bottom===h-1)return direct;
 const foot=queue.filter(i=>Math.floor(i/w)>=bottom-2).map(i=>i%w).sort((a,b)=>a-b);
 const x=foot[Math.floor(foot.length/2)],reach=Math.min(Math.ceil(h*.05),Math.ceil((right-left+1)/2));
 // Find a stable foreground support immediately below the visible plume.
 // A same-depth result adds no evidence over the original command.
 for(let y=bottom;y<=Math.min(h-1,bottom+reach);y+=2){
  const uv=[(x+.5)/w,(y+.5)/h],hit=project(uv);
  if(!hit.ok||direct.ok&&hit.depth>=direct.depth-.25)continue;
  const next=project([uv[0],Math.min(1,uv[1]+2/h)]);
  if(next.ok&&Math.abs(next.depth-hit.depth)<.10)return {...hit,sampledPoint:uv,method:'visible-plume-support'};
 }
 return direct;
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
