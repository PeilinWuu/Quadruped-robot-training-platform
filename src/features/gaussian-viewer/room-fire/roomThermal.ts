import { fireAsset } from '../../../services/room-fire/roomFireService'
import type { ThermalTrack, Triple } from '../thermal/thermalMath'

export interface RoomThermalSnapshot {kind:'room';tracks:ThermalTrack[];playbackSeconds:number;sourceLabel:string}
interface Metadata {
 schema:string;dimensions:Triple;lower:Triple;extent:Triple;layout:string;stride:number;fps:number
 byteLength:number;sha256:string;file:string
 frames:Array<{sourceFrame:number;solidIndex:number}>
}
export async function loadRoomThermal(visual:{frames:Array<{sourceFrame:number}>;gsNative:{rows:Array<{solidIndex:number}>}},signal:AbortSignal){
 const read=async(path:string)=>{const r=await fetch(fireAsset('room/thermal/'+path),{signal});if(!r.ok)throw Error('新版火场温度资源缺失：'+path);return r}
 const meta=await(await read('metadata.json')).json() as Metadata
 if(meta.schema!=='houdini-room-thermal-v1'||meta.layout!=='zyx'||meta.stride!==2||meta.file!=='frames.bin'||meta.dimensions.length!==3||meta.dimensions.some(n=>!Number.isInteger(n)||n<2)||meta.extent.length!==3||meta.extent.some(n=>!Number.isFinite(n)||n<=0)||meta.lower.length!==3||!meta.lower.every(Number.isFinite)||!Number.isFinite(meta.fps)||meta.fps<=0)throw Error('温度场格式无效')
 if(meta.frames.length!==visual.frames.length||meta.frames.some((f,i)=>f.sourceFrame!==visual.frames[i].sourceFrame||f.solidIndex!==visual.gsNative.rows[i].solidIndex))throw Error('温度与三维烟火帧不匹配')
 const bytes=new Uint8Array(await(await read(meta.file)).arrayBuffer()),size=meta.dimensions.reduce((a,b)=>a*b,1)*2
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
 if(bytes.length!==size*meta.frames.length||bytes.length!==meta.byteLength||hash!==meta.sha256)throw Error('温度缓存完整性校验失败')
 // Copy only two small frames into a worker message, never the full sequence buffer.
 const cache=new Map<number,Uint8Array>()
 const frame=(i:number)=>{let a=cache.get(i);if(!a){a=bytes.slice(i*size,(i+1)*size);cache.set(i,a)}return a}
 return {snapshot(seconds:number):RoomThermalSnapshot{
  const x=Math.max(0,Math.min(meta.frames.length-1,seconds*meta.fps)),j=Math.floor(x),k=Math.min(j+1,meta.frames.length-1)
  for(const i of cache.keys())if(i!==j&&i!==k)cache.delete(i)
  const grid={dimensions:meta.dimensions,lower:meta.lower,extent:meta.extent,current:frame(j),next:frame(k),alpha:x-j,stride:2,layout:'zyx' as const,cellCentres:true}
  return {kind:'room',playbackSeconds:seconds,sourceLabel:'Houdini 气体温度 + 物体表面温度',tracks:[{offset:0,gas:{...grid,channel:0},solid:{...grid,channel:1}}]}
 }}
}
