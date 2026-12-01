// Known-map geometry only. Never pass fire fields, scenario identity or success labels here.
export const CANDIDATE_VERSION='geometry-candidates-v1';
export const SCREEN={min:[5.44,.695,-4.455],max:[5.56,2.345,-3.605]};
export const LIMITS={observeMin:.8,observeMax:3.2,workMin:.8,workMax:1.6,minVisible:2/9,perRole:3,separation:.4};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const round=n=>Math.round(n*1000)/1000;
export function segmentBox(a,b,box){
 let lo=0,hi=1;
 for(let axis=0;axis<3;axis++){
  const d=b[axis]-a[axis];
  if(Math.abs(d)<1e-12){if(a[axis]<box.min[axis]||a[axis]>box.max[axis])return false;continue;}
  const t0=(box.min[axis]-a[axis])/d,t1=(box.max[axis]-a[axis])/d;
  lo=Math.max(lo,Math.min(t0,t1));hi=Math.min(hi,Math.max(t0,t1));if(lo>hi)return false;
 }
 return hi>=0&&lo<=1;
}
function reachable(nav,robot){
 const d=nav.data,start=nav.index(robot),cost=new Int32Array(d.blocked.length).fill(-1);
 if(start<0||d.blocked[start])return cost;
 const queue=[start];cost[start]=0;
 for(let k=0;k<queue.length;k++){
  const i=queue[k],x=i%d.width,z=Math.floor(i/d.width);
  for(const [nx,nz]of [[x-1,z],[x+1,z],[x,z-1],[x,z+1]]){
   const j=nz*d.width+nx;if(nx<0||nz<0||nx>=d.width||nz>=d.height||d.blocked[j]||cost[j]>=0)continue;
   cost[j]=cost[i]+1;queue.push(j);
  }
 }
 return cost;
}
export function visibilityAt(geometry,cell,target,screenPresent){
 const samples=geometry.targets[target].samples,origin=[cell.position[0],geometry.cameraHeight,cell.position[1]];
 return cell.visible[target].filter(i=>!screenPresent||!segmentBox(origin,samples[i],SCREEN)).length/samples.length;
}
export function generateCandidates(nav,geometry,{robot,tick,screenPresent=false}){
 if(geometry.sourceSha256!==nav.data.sourceSha256)throw Error('candidate geometry/navigation mismatch');
 const costs=reachable(nav,robot),candidates=[],targets=[];
 const robotCell=geometry.cells.find(cell=>cell.index===nav.index(robot));
 const revision=`t${tick}-p${robot.map(v=>Math.round(v*10000)).join('_')}-s${screenPresent?1:0}`;
 for(const [target,info]of Object.entries(geometry.targets)){
  const center=[info.position[0],info.position[2]],pool=[];
  for(const cell of geometry.cells){
   if(costs[cell.index]<0||!nav.free(cell.position))continue;
   const range=distance(cell.position,center);if(range<LIMITS.observeMin||range>LIMITS.observeMax)continue;
   const visible=visibilityAt(geometry,cell,target,screenPresent);
   if(visible<LIMITS.minVisible)continue;
   pool.push({cell,range,visible,travel:costs[cell.index]*nav.data.cell});
  }
  for(const role of ['observe','work']){
   const rows=pool.filter(r=>role==='observe'||r.range<=LIMITS.workMax&&r.range>=LIMITS.workMin);
   // Geometric coverage, travel cost and angular diversity. No claims of learned information gain.
   rows.sort((a,b)=>(b.visible*3-b.travel*.15-Math.abs(b.range-(role==='work'?1.1:1.9))*.2)-(a.visible*3-a.travel*.15-Math.abs(a.range-(role==='work'?1.1:1.9))*.2)||a.cell.index-b.cell.index);
   const selected=[];
   while(rows.length&&selected.length<LIMITS.perRole){
    if(selected.length)rows.sort((a,b)=>{
     const score=r=>r.visible*3-r.travel*.15+Math.min(...selected.map(s=>distance(r.cell.position,s.cell.position)))*.7;
     return score(b)-score(a)||a.cell.index-b.cell.index;
    });
    const row=rows.shift();if(selected.some(s=>distance(s.cell.position,row.cell.position)<LIMITS.separation))continue;
    const path=nav.path(robot,row.cell.position);if(!path)continue;
    selected.push(row);
    candidates.push({id:`${revision}:${target}:${role}:${row.cell.index}`,target,role,position:[...row.cell.position],
     distanceToTarget:round(row.range),pathLength:round(path.slice(1).reduce((s,p,i)=>s+distance(path[i],p),0)),
     geometricVisibility:round(row.visible),lookAt:[...info.position]});
   }
  }
  targets.push({id:target,position:[...info.position],currentGeometricVisibility:robotCell?round(visibilityAt(geometry,robotCell,target,screenPresent)):0,
   observationCandidates:candidates.filter(c=>c.target===target&&c.role==='observe').length,
   workCandidates:candidates.filter(c=>c.target===target&&c.role==='work').length});
 }
 return {version:CANDIDATE_VERSION,revision,generatedAtTick:tick,geometrySourceSha256:geometry.sourceSha256,
  screenPresent,targets,candidates,limits:{...LIMITS},
  scope:'Known-map sampled geometric visibility, not image evidence or fire-risk safety. Choose a current ID; reobserve after arrival.'};
}
export function workEligibility(nav,geometry,robot,target,screenPresent){
 const center=geometry.targets[target]?.position;if(!center)return {ok:false,reason:'unknown-target'};
 const range=distance(robot,[center[0],center[2]]);
 if(!nav.free(robot)||range<LIMITS.workMin||range>LIMITS.workMax)return {ok:false,reason:'outside-work-range'};
 // Only a sampled, geometrically checked pose is eligible. This is a spatial discretization,
 // not proximity to an authored operate/kitchen waypoint.
 const cell=geometry.cells.find(c=>distance(robot,c.position)<1e-5);
 if(!cell||visibilityAt(geometry,cell,target,screenPresent)<LIMITS.minVisible)return {ok:false,reason:'work-line-of-sight-unavailable'};
 return {ok:true,reason:'geometry-eligible'};
}
