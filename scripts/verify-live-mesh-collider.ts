import {readFile,writeFile} from 'node:fs/promises'
import {MeshCollider} from '../src/services/robot-collision/meshCollider'
const file=await readFile('public/mesh-collision/office_01-v5/collider.bin')
const mesh=new MeshCollider(file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength))
const report=JSON.parse(await readFile('data/gs-mesh/office_01-v5/floor/collision-audit/report.json','utf8'))
const times:number[]=[],results=[]
for(const route of report.routes){
  const before=performance.now()
  const hit=mesh.sweep(route.start,route.end,{half:[.38,.18],yaw:route.yaw},.05,.55)
  times.push(performance.now()-before)
  const status=hit?(hit.initial?'initial_overlap':'blocked'):'clear'
  if(status!==route.status)throw new Error(`Status mismatch ${route.id}: ${status} vs ${route.status}`)
  if(hit&&Math.abs(hit.time-route.contact_fraction)*route.length>.0021)throw new Error(`Contact mismatch ${route.id}`)
  results.push({id:route.id,status,time:hit?.time??null})
}
// Typical keyboard frames, including repeated blocked movement.
const route=report.routes.find((r:{status:string})=>r.status==='blocked')
const start=route.start as [number,number],end:[number,number]=[start[0]+Math.cos(route.yaw)*.01,start[1]+Math.sin(route.yaw)*.01]
const frameTimes=[]
for(let i=0;i<120;i++){const t=performance.now();mesh.resolve(start,end,{half:[.38,.18],yaw:route.yaw},.05,.55);frameTimes.push(performance.now()-t)}
frameTimes.sort((a,b)=>a-b)
const summary={routes:results,routeMaxMs:Math.max(...times),frameMedianMs:frameTimes[60],frameP95Ms:frameTimes[114]}
await writeFile('data/gs-mesh/office_01-v5/floor/collision-audit/live-collider-qa.json',JSON.stringify(summary,null,2))
console.log(JSON.stringify({routes:results.length,routeMaxMs:summary.routeMaxMs,frameMedianMs:summary.frameMedianMs,frameP95Ms:summary.frameP95Ms}))
