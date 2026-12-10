import {Navigation} from './episode-v1.mjs';
import {cameraRay} from './visual-geometry.mjs';

export const UNKNOWN=-1, FREE=0, OCCUPIED=1;
export const VIEWS=['front','right','back','left'];
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export function viewPose(robot,heading,view,groundY=0){
 const angle=heading-VIEWS.indexOf(view)*Math.PI/2;
 const position=[robot[0],groundY+.5,robot[1]];
 return {position,target:[position[0]+Math.cos(angle),groundY+.46,position[2]-Math.sin(angle)]};
}

// Range along each normalized camera ray in metres. A value at maxRange is a miss.
export function simulateDepthScan({pose,fov=65,width=80,height=45,maxRange=4.5,depthGeometry,screenPresent=false,opaqueBoxes=[]}){
 const packet={pose,fov,width,height},depth=new Float32Array(width*height),preview=new Uint8ClampedArray(width*height*4);
 for(let i=0;i<depth.length;i++){
  const ray=cameraRay(packet,[(i%width+.5)/width,(Math.floor(i/width)+.5)/height]);
  const hit=depthGeometry.raycast(ray.origin,ray.direction,{near:.025,far:maxRange,screenPresent,opaqueBoxes});
  const range=depth[i]=hit?.distance??maxRange,t=range/maxRange;
  preview.set(hit?[255*(1-t),255*(1-Math.abs(t*2-1)),255*t,255]:[40,40,40,255],4*i);
 }
 return {...packet,maxRange,depth,preview};
}

export function scanHit(scan,uv){
 const {width,height,depth,maxRange,pose}=scan;
 const x=Math.min(width-1,Math.max(0,Math.floor(uv[0]*width))),y=Math.min(height-1,Math.max(0,Math.floor(uv[1]*height)));
 const range=depth[y*width+x],ray=cameraRay(scan,[(x+.5)/width,(y+.5)/height]);
 return {hit:range>0&&range<maxRange,distance:range,position:ray.direction.map((d,i)=>pose.position[i]+range*d)};
}

// Local floor pixel snap: avoids wasting a full MLLM turn when a valid floor click grazes a jamb/baseboard.
export function floorHit(y,range=[-.08,.08]){return Number.isFinite(y)&&y>=range[0]&&y<=range[1];}
export function snapFloorPixel(scan,uv,{maxHeight=.08,radiusFrac=.045}={}){
 const direct=scanHit(scan,uv);
 if(direct.hit&&floorHit(direct.position[1],scan.floorRange??[-maxHeight,maxHeight]))return {...direct,snapped:false,uv:[...uv]};
 const rx=Math.max(1,Math.ceil(scan.width*radiusFrac)),ry=Math.max(1,Math.ceil(scan.height*radiusFrac));
 let best=null,bestD2=Infinity;
 for(let dy=-ry;dy<=ry;dy++)for(let dx=-rx;dx<=rx;dx++){
  if(dx===0&&dy===0)continue;
  const u=uv[0]+dx/scan.width,v=uv[1]+dy/scan.height;
  if(u<0||u>1||v<0||v>1)continue;
  const d2=dx*dx+dy*dy;if(d2>=bestD2)continue;
  const h=scanHit(scan,[u,v]);
  if(h.hit&&floorHit(h.position[1],scan.floorRange??[-maxHeight,maxHeight])){bestD2=d2;best={...h,snapped:true,uv:[u,v]};}
 }
 return best??{...direct,snapped:false,uv:[...uv]};
}

// Fast-RUA style 3D measurement tool: offloads spatial distance, height, and thermal/RGB cues from the MLLM.
export function inspectPixel({rgbPixels,thermalPixels,depthScan,uv,width,height}){
 const h=scanHit(depthScan,uv);
 const cx=Math.min(width-1,Math.max(0,Math.floor(uv[0]*width))),cy=Math.min(height-1,Math.max(0,Math.floor(uv[1]*height)));
 const r=Math.max(6,Math.round(Math.min(width,height)*.03));
 let localHotPixels=0,localWarmPixels=0;
 for(let y=Math.max(0,cy-r);y<=Math.min(height-1,cy+r);y++)for(let x=Math.max(0,cx-r);x<=Math.min(width-1,cx+r);x++){
  const i=(y*width+x)*4;
  if(thermalPixels&&thermalPixels[i]>62)localHotPixels++;
  if(rgbPixels&&rgbPixels[i]>140&&rgbPixels[i]>rgbPixels[i+1]*1.12&&rgbPixels[i+1]>rgbPixels[i+2]*1.15)localWarmPixels++;
 }
 return {hit:h.hit,distance:h.hit?Number(h.distance.toFixed(2)):null,position:h.hit?h.position.map(v=>Number(v.toFixed(2))):null,
  isFloor:Boolean(h.hit&&floorHit(h.position[1],depthScan.floorRange)),localHotPixels,localWarmPixels};
}

export function detectAndMapFire({rgbPixels,thermalPixels,depthScan,width,height}){
 if(rgbPixels.length!==width*height*4||thermalPixels.length!==rgbPixels.length)throw Error('unaligned RGB/thermal images');
 const marked=new Uint8Array(width*height),hot=i=>thermalPixels[i*4]>62;
 const warm=i=>rgbPixels[i*4]>140&&rgbPixels[i*4]>rgbPixels[i*4+1]*1.12&&rgbPixels[i*4+1]>rgbPixels[i*4+2]*1.15;
 let best=null;
 for(let i=0;i<marked.length;i++){
  if(marked[i]||!hot(i))continue;
  const queue=[i];marked[i]=1;let sx=0,sy=0,warmCount=0;
  for(let k=0;k<queue.length;k++){
   const p=queue[k],x=p%width,y=Math.floor(p/width);sx+=x;sy+=y;
   const adjacent=[x>0?p-1:-1,x+1<width?p+1:-1,p-width,p+width];
   if(warm(p)||adjacent.some(j=>j>=0&&j<marked.length&&warm(j)))warmCount++;
   for(const j of adjacent)if(j>=0&&j<marked.length&&!marked[j]&&hot(j)){marked[j]=1;queue.push(j);}
  }
  if(queue.length<25||warmCount<3||best&&queue.length<=best.hotPixels)continue;
  const cx=sx/queue.length,cy=sy/queue.length;
  // The centroid of a concave cluster can lie off the surface.
  const center=queue.reduce((a,b)=>Math.hypot(b%width-cx,Math.floor(b/width)-cy)<Math.hypot(a%width-cx,Math.floor(a/width)-cy)?b:a);
  const uv=[(center%width+.5)/width,(Math.floor(center/width)+.5)/height],point=scanHit(depthScan,uv);
  if(point.hit)best={found:true,anchor:point.position,hotPixels:queue.length,uv};
 }
 return best??{found:false};
}

export class OnlineDepthMapper extends Navigation {
 constructor({origin=[0,0],size=512,cell=.04,robotRadius=.22,floorRange}={}){
  super({lower:origin.map(v=>v-size*cell/2),width:size,height:size,cell,sourceSha256:'online-depth-v1',blocked:new Uint8Array(size*size).fill(1)});
  this.floorRange=floorRange;
  this.grid=new Int8Array(size*size).fill(UNKNOWN);this.robotRadius=robotRadius;this.fireAnchor=null;
  this.observedVoxels=new Set();this.trail=[];this.survivors=[];
 }
 recordTrail(pos){
  const last=this.trail.at(-1);
  if(!last||dist(last,pos)>=.15)this.trail.push([pos[0],pos[1]]);
 }
 // Flood only the observed, inflated free component once per four-view scan.
 reachableFloor(from){
  const {width,blocked}=this.data,seen=new Uint8Array(blocked.length);
  if(!this.free(from))return seen;
  const start=this.index(from),queue=[start];seen[start]=1;
  for(let k=0;k<queue.length;k++){
   const i=queue[k],x=i%width;
   for(const j of [x>0?i-1:-1,x+1<width?i+1:-1,i-width,i+width]){
    if(j>=0&&j<seen.length&&!seen[j]&&!blocked[j]){seen[j]=1;queue.push(j);}
   }
  }
  return seen;
 }
 // A visible-floor endpoint faces a frontier if observed free cells ahead
 // border unknown space. Stop at obstacles; never recommend stepping into UNKNOWN.
 facesFrontier(from,to){
  const length=dist(from,to);
  if(!length)return false;
  const dx=(to[0]-from[0])/length,dz=(to[1]-from[1])/length;
  for(let d=this.data.cell;d<=.36;d+=this.data.cell){
   const i=this.index([to[0]+dx*d,to[1]+dz*d]);
   if(i<0||this.grid[i]===OCCUPIED)return false;
   if(this.grid[i]===UNKNOWN)return true;
  }
  return false;
 }
 markSurvivor(anchor,note=''){this.survivors.push({anchor:[...anchor],note:String(note||'').slice(0,120)});}
 voxel(p){return p.map(v=>Math.floor(v/.16)).join(',');}
 footprint(pos){
  const {cell}=this.data,r=Math.ceil(.25/cell);
  for(let x=-r;x<=r;x++)for(let z=-r;z<=r;z++){
   const p=[pos[0]+x*cell,pos[1]+z*cell],i=this.index(p);
   if(i>=0&&dist(this.point(i),pos)<=.25){this.grid[i]=FREE;this.data.blocked[i]=0;}
  }
 }
 integrateDepthScan(scan){
  const {position:o}=scan.pose,{cell}=this.data,obstacles=new Set();
  for(let i=0;i<scan.depth.length;i++){
   const uv=[(i%scan.width+.5)/scan.width,(Math.floor(i/scan.width)+.5)/scan.height];
   const {position:p,hit}=scanHit(scan,uv),n=Math.ceil(scan.depth[i]/(cell*.8));
   for(let k=0;k<n;k++){
    const t=k/n,y=o[1]+(p[1]-o[1])*t;
    if(y<(this.floorRange?.[0]??0)||y>.85)continue;
    const x=o[0]+(p[0]-o[0])*t,z=o[2]+(p[2]-o[2])*t;
    if(k%3===0)this.observedVoxels.add(this.voxel([x,y,z]));
    const j=this.index([x,z]);if(j>=0&&this.grid[j]===UNKNOWN&&y<=.65)this.grid[j]=FREE;
   }
   const j=this.index([p[0],p[2]]);
   if(hit&&j>=0&&(this.floorRange?p[1]>this.floorRange[1]:p[1]>=.06)&&p[1]<=.65)obstacles.add(j);
  }
  for(const i of obstacles)this.grid[i]=OCCUPIED;
  this.footprint([o[0],o[2]]);this.recordTrail([o[0],o[2]]);this.rebuild();
 }
 rebuild(){
  const {blocked,width,cell}=this.data,r=Math.ceil(this.robotRadius/cell);
  for(let i=0;i<blocked.length;i++)blocked[i]=Number(this.grid[i]!==FREE);
  for(let i=0;i<blocked.length;i++)if(this.grid[i]===OCCUPIED){
   for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
    const x=i%width+dx,j=i+dz*width+dx;
    if(x>=0&&x<width&&j>=0&&j<blocked.length&&Math.hypot(dx,dz)*cell<=this.robotRadius)blocked[j]=1;
   }
  }
 }
 planExploredPath(from,to){
  if(!this.free(from))return null;
  let path=this.path(from,to);
  if(!path){
   const nearby=[],r=Math.ceil(.35/this.data.cell),base=this.index(to);
   if(base<0)return null;
   for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++){
    const i=base+dx+dz*this.data.width,p=this.point(i),distance=dist(p,to);
    if(distance<=.35&&this.free(p))nearby.push({p,distance});
   }
   for(const {p} of nearby.sort((a,b)=>a.distance-b.distance)){path=this.path(from,p);if(path)break;}
  }
  if(!path)return null;
  const points=[from];let left=2.5;
  for(const next of path.slice(1)){
   const last=points.at(-1),d=dist(last,next);
   if(d>left){points.push(next.map((v,i)=>last[i]+(v-last[i])*left/d));break;}
   points.push(next);left-=d;
  }
  return points;
 }
 detectAndMapFire(input){const result=detectAndMapFire(input);if(result.found)this.fireAnchor=[...result.anchor];return result;}
 knownLine(a,b){
  const n=Math.ceil(Math.hypot(...a.map((v,i)=>v-b[i]))/.08);
  for(let k=0;k<n;k++)if(!this.observedVoxels.has(this.voxel(a.map((v,i)=>v+(b[i]-v)*k/n))))return false;
  return true;
 }
 renderLocalMapImage(robotPos,heading,fireAnchor=this.fireAnchor){
  const {width,height}=this.data,data=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<this.grid.length;i++){
   const v=this.grid[i],p=this.point(i),dx=p[0]-robotPos[0],dz=p[1]-robotPos[1];
   const ahead=dx*Math.cos(heading)-dz*Math.sin(heading),side=dx*Math.sin(heading)+dz*Math.cos(heading);
   const arrow=ahead>=-.13&&ahead<.27&&Math.abs(side)<(.27-ahead)*.46;
   const fire=fireAnchor&&Math.hypot(p[0]-fireAnchor[0],p[1]-fireAnchor[2])<.18;
   const survivor=this.survivors.some(s=>Math.hypot(p[0]-s.anchor[0],p[1]-s.anchor[2])<.18);
   const visited=v===FREE&&this.trail.some(t=>Math.hypot(p[0]-t[0],p[1]-t[1])<.09);
   data.set(arrow?[35,145,255,255]:fire?[255,65,42,255]:survivor?[34,211,153,255]:visited?[158,210,232,255]:v===FREE?[217,222,225,255]:v===OCCUPIED?[8,10,12,255]:[62,66,72,255],i*4);
  }
  return {width,height,data};
 }
}

