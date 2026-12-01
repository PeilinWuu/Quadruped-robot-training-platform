// RGB detections and known camera poses only. No fire-cache/source coordinates.
// Mask centres are NOT material feature tracks: outputs remain regional hypotheses.
export type Vec3 = [number, number, number]
export type FireRegion = { confidence:number; polygon:number[][] }
export type FireCamera = { world:number[]; projection:number[]; width:number; height:number; content:{x:number;y:number;width:number;height:number} }
export type SurfaceDepth = {width:number;height:number;values:ArrayLike<number>}
export type FireObservation = { camera:FireCamera; regions:FireRegion[]; time:number; capturedAt:number; surfaceDepth?:SurfaceDepth }
export type Bearing = { origin:Vec3; direction:Vec3; confidence:number; maxDistance?:number }
export type FireLocation = { id:number; position:Vec3; radius:number; views:number; residual:number; observedAt:number; time:number }
const dot=(a:Vec3,b:Vec3)=>a.reduce((v,x,i)=>v+x*b[i],0)
const sub=(a:Vec3,b:Vec3):Vec3=>a.map((x,i)=>x-b[i]) as Vec3
const length=(v:Vec3)=>Math.hypot(...v)
export const distance=(a:Vec3,b:Vec3)=>length(sub(a,b))
const scale=(a:Vec3,s:number):Vec3=>a.map(x=>x*s) as Vec3
const add=(a:Vec3,b:Vec3):Vec3=>a.map((x,i)=>x+b[i]) as Vec3

// Rigid camera-to-world pose; inverse projection shares the RGB letterbox convention.
export function projectFirePoint(camera:FireCamera,point:Vec3){
 const m=camera.world,p=camera.projection,c=camera.content
 if(m.length!==16||p.length!==16||![...m,...p,...point].every(Number.isFinite))return null
 const v=sub(point,[m[12],m[13],m[14]])
 const x=dot(v,[m[0],m[1],m[2]]),y=dot(v,[m[4],m[5],m[6]]),depth=-dot(v,[m[8],m[9],m[10]])
 if(depth<=.05)return null
 const px=c.x+(x/depth*p[0]-p[8]+1)*c.width/2,py=c.y+(1-y/depth*p[5]+p[9])*c.height/2
 if(px<c.x+2||py<c.y+2||px>c.x+c.width-2||py>c.y+c.height-2)return null
 return {x:px,y:py,depth}
}
function insidePolygon(x:number,y:number,pts:number[][]){
 let inside=false
 for(let i=0,j=pts.length-1;i<pts.length;j=i++){
  const a=pts[i],b=pts[j]
  if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside
 }
 return inside
}
// A missed detection is evidence only where background geometry confirms visibility.
// Unknown depth, off-screen and occluded observations must not carve away candidates.
export function maskEvidence(o:FireObservation,point:Vec3):'support'|'miss'|'unknown'{
 const q=projectFirePoint(o.camera,point);if(!q)return 'unknown'
 const c=o.camera.content,d=o.surfaceDepth
 if(d){
  const ix=Math.min(d.width-1,Math.max(0,Math.floor((q.x-c.x)/c.width*d.width))),iy=Math.min(d.height-1,Math.max(0,Math.floor((q.y-c.y)/c.height*d.height)))
  const z=d.values[iy*d.width+ix]
  if(!Number.isFinite(z)||z<=0||q.depth>z+.05)return 'unknown'
 }
 if(o.regions.some(r=>r.confidence>=.25&&r.polygon.length>=3&&r.polygon.every(p=>p.length===2&&p.every(Number.isFinite))&&insidePolygon(q.x,q.y,r.polygon)))return 'support'
 return d?'miss':'unknown'
}

export function bearingAt(camera:FireCamera,x:number,y:number):Bearing|null {
 const {world:m,projection:p,content:c}=camera
 if(m.length!==16||p.length!==16||![...m,...p,x,y,c.x,c.y,c.width,c.height].every(Number.isFinite)||c.width<=0||c.height<=0||p[0]<=0||p[5]<=0||Math.abs(p[11]+1)>1e-4)return null
 if(x<c.x||y<c.y||x>c.x+c.width||y>c.y+c.height)return null
 const cx=(2*(x-c.x)/c.width-1+p[8])/p[0],cy=(1-2*(y-c.y)/c.height+p[9])/p[5]
 const v:Vec3=[m[0]*cx+m[4]*cy-m[8],m[1]*cx+m[5]*cy-m[9],m[2]*cx+m[6]*cy-m[10]]
 return {origin:[m[12],m[13],m[14]],direction:scale(v,1/length(v)),confidence:1}
}
export function regionBearing(camera:FireCamera,r:FireRegion,depth?:SurfaceDepth):Bearing|null {
 if(!Number.isFinite(r.confidence)||r.confidence<.25||r.polygon.length<3)return null
 const c=camera.content,pts=r.polygon
 // Clipped regions have biased centres. Exclude the image/letterbox boundary.
 if(pts.some(p=>p.length!==2||!p.every(Number.isFinite)||p[0]<=c.x+2||p[1]<=c.y+2||p[0]>=c.x+c.width-2||p[1]>=c.y+c.height-2))return null
 let area=0,x=0,y=0
 for(let i=0;i<pts.length;i++){const a=pts[i],b=pts[(i+1)%pts.length],cross=a[0]*b[1]-b[0]*a[1];area+=cross;x+=(a[0]+b[0])*cross;y+=(a[1]+b[1])*cross}
 if(Math.abs(area)<48)return null
 const px=x/(3*area),py=y/(3*area),ray=bearingAt(camera,px,py)
 if(!ray)return null
 if(depth){
  const ix=Math.min(depth.width-1,Math.max(0,Math.floor((px-c.x)/c.width*depth.width))),iy=Math.min(depth.height-1,Math.max(0,Math.floor((py-c.y)/c.height*depth.height)))
  const d=depth.values[iy*depth.width+ix],m=camera.world
  const cosine=dot(ray.direction,[-m[8],-m[9],-m[10]])
  // Surface depth bounds a visible emitting region; it does NOT locate it.
  if(!Number.isFinite(d)||d<=0||cosine<=.01)return null
  ray.maxDistance=d/cosine+.05
 }
 return {...ray,confidence:r.confidence}
}
function error(ray:Bearing,p:Vec3){const v=sub(p,ray.origin),t=dot(v,ray.direction);return {depth:t,residual:length(sub(v,scale(ray.direction,t)))}}
export function intersect(a:Bearing,b:Bearing):Vec3|null {
 if(distance(a.origin,b.origin)<.25)return null
 const c=dot(a.direction,b.direction),den=1-c*c
 if(den<Math.sin(5*Math.PI/180)**2)return null
 const w=sub(a.origin,b.origin),d=dot(a.direction,w),e=dot(b.direction,w)
 const t=(c*e-d)/den,u=(e-c*d)/den
 if(t<.3||u<.3||t>Math.min(12,a.maxDistance??12)||u>Math.min(12,b.maxDistance??12))return null
 const p=add(a.origin,scale(a.direction,t)),q=add(b.origin,scale(b.direction,u))
 if(distance(p,q)>.25)return null
 return scale(add(p,q),.5)
}
function fit(rays:Bearing[]):Vec3|null {
 const a=Array.from({length:3},()=>[0,0,0,0])
 for(const r of rays)for(let i=0;i<3;i++)for(let j=0;j<3;j++){
  const q=(i===j?1:0)-r.direction[i]*r.direction[j]
  a[i][j]+=q;a[i][3]+=q*r.origin[j]
 }
 for(let col=0;col<3;col++){
  let pivot=col;for(let r=col+1;r<3;r++)if(Math.abs(a[r][col])>Math.abs(a[pivot][col]))pivot=r
  if(Math.abs(a[pivot][col])<1e-5)return null
  ;[a[col],a[pivot]]=[a[pivot],a[col]]
  const v=a[col][col];for(let j=col;j<4;j++)a[col][j]/=v
  for(let r=0;r<3;r++)if(r!==col){const f=a[r][col];for(let j=col;j<4;j++)a[r][j]-=f*a[col][j]}
 }
 return [a[0][3],a[1][3],a[2][3]]
}
function uniqueMatch(rays:Bearing[],p:Vec3):Bearing|null {
 const matches=rays.map(ray=>({ray,...error(ray,p)})).filter(x=>x.depth>=.3&&x.depth<=Math.min(12,x.ray.maxDistance??12)).sort((a,b)=>a.residual/a.depth-b.residual/b.depth)
 const best=matches[0];if(!best||best.residual>Math.min(.25,best.depth*.035))return null
 // Nearby competing detections make cross-view correspondence ambiguous.
 const next=matches[1];if(next&&next.residual/next.depth<(best.residual/best.depth+.012)*1.8)return null
 return best.ray
}
export class FireLocalizer {
 private history:Array<FireObservation&{rays:Bearing[];origin:Vec3}>=[]
 private nextId=1
 locations:FireLocation[]=[]
 time:number|null=null
 lastMessage='暂停火场后，移动到三个不同位置观察同一区域'
 get views(){return this.history.length}
 reset(){this.history=[];this.locations=[];this.time=null;this.nextId=1;this.lastMessage='等待新的 RGB 观察'}
 observe(observation:FireObservation):boolean {
  if(!Number.isFinite(observation.time))return false
  if(this.time!==null&&Math.abs(this.time-observation.time)>.01)this.reset()
  this.time=observation.time
  const rays=observation.regions.map(r=>regionBearing(observation.camera,r,observation.surfaceDepth)).filter((r):r is Bearing=>!!r).sort((a,b)=>b.confidence-a.confidence).slice(0,20)
  if(!rays.length&&!(observation.surfaceDepth&&observation.regions.length===0)){this.lastMessage='尚无可定位的完整火焰轮廓；请把火焰移到画面中央';return false}
  if(!bearingAt(observation.camera,observation.camera.width/2,observation.camera.height/2))return false
  const origin=observation.camera.world.slice(12,15) as Vec3
  if(this.history.some(h=>distance(h.origin,origin)<.25)){this.lastMessage='需要平移至少约 0.25 米；原地转头不增加定位证据';return false}
  if(this.history.length>=16){this.lastMessage='本轮已记录 16 个位置；请导出证据后清空并开始下一轮';return false}
  const previous=this.history.slice()
  this.history.push({...observation,rays,origin})
  // Recheck old records too. Two displaced clear misses retire a stale candidate;
  // one missed mask is tolerated because smoke and detector false negatives exist.
  const consistency=(p:Vec3)=>{
   const votes=this.history.map(h=>maskEvidence(h,p))
   return {support:votes.filter(v=>v==='support').length,miss:votes.filter(v=>v==='miss').length}
  }
  this.locations=this.locations.filter(p=>consistency(p.position).miss<2)
  const candidates:Array<{point:Vec3;rays:Bearing[]}>=[]
  for(const old of previous)for(const a of old.rays)for(const b of rays){
   const point=intersect(a,b);if(!point||uniqueMatch(old.rays,point)!==a||uniqueMatch(rays,point)!==b)continue
   const support=[a,b]
   for(const h of previous){if(h===old)continue;const match=uniqueMatch(h.rays,point);if(match)support.push(match)}
   if(support.length>=3)candidates.push({point,rays:support})
  }
  candidates.sort((a,b)=>b.rays.length-a.rays.length)
  const accepted:Vec3[]=[]
  for(const candidate of candidates){
   const point=fit(candidate.rays);if(!point||!point.every(Number.isFinite)||accepted.some(p=>distance(p,point)<.5))continue
   const evidence=consistency(point)
   if(evidence.support<3||evidence.miss>=2)continue
   const errors=candidate.rays.map(r=>error(r,point))
   if(errors.some((e,i)=>e.depth<.3||e.depth>Math.min(12,candidate.rays[i].maxDistance??12)||e.residual>Math.min(.25,e.depth*.035)))continue
   const residual=Math.max(...errors.map(e=>e.residual))
   const sin=Math.max(...candidate.rays.flatMap(a=>candidate.rays.map(b=>Math.sqrt(Math.max(0,1-dot(a.direction,b.direction)**2)))))
   // Approximate angular sensitivity plus a regional uncertainty floor;
   // this is not a calibrated probability or centimetre-accurate fire location.
   const radius=Math.max(.3,residual+Math.max(...errors.map(e=>e.depth))*.025/Math.max(sin,.001))
   if(radius>1.5)continue
   const existing=this.locations.find(p=>distance(p.position,point)<.5)
   const row:FireLocation={id:existing?.id??this.nextId++,position:point,radius,views:candidate.rays.length,residual,observedAt:observation.capturedAt,time:observation.time}
   if(existing){if(row.views>=existing.views)Object.assign(existing,row)}else if(this.locations.length<32)this.locations.push(row)
   accepted.push(point)
  }
  this.lastMessage=this.locations.length?`画面橙色虚线标出 ${this.locations.length} 个候选；继续换位置核验，遮挡时不作否定判断`:this.views<3?`已记录 ${this.views} 个位置；继续横向平移并保持看向同一片火焰`:'视角已足够，但轮廓对应仍不确定；请换到斜侧观察，暂不强行给坐标'
  return true
 }
 export(){return {schema:'rgb-fire-bearing-map-v2',coordinateFrame:'GS world, metres, Y up',fireTime:this.time,
  method:'Centre-ray proposals + full-mask reprojection support in >=3 displaced views; retire after >=2 visible misses; optional GS surface-depth upper bound',
  limitations:'Frozen fire only. Region centres are not material features. Uncertainty is heuristic. No thermal/source/volume ground truth, no SLAM, no clearance or navigation guarantee.',
  observations:this.history.map(h=>({origin:h.origin,rays:h.rays,regions:h.regions,camera:h.camera,capturedAt:h.capturedAt,hasSurfaceDepth:!!h.surfaceDepth})),
  // Export per-candidate evidence without duplicating megabytes of depth images.
  evidence:this.locations.map(p=>({id:p.id,views:this.history.map(h=>maskEvidence(h,p.position))})),locations:this.locations}}
}
