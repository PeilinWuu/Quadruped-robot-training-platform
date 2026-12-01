import boxes from './officeCollision.json'
import { sweepAndSlide, constrainRotation } from './collisionMath'
import type { Footprint, Point2 } from './collisionMath'
import { MeshCollider } from './meshCollider'
const meshBase = '/mesh-collision/office_01-v5/'
export const robotCollisionService = {
  boxes, enabled:true, debug:false, sceneAvailable:false, blocked:null as string|null,
  mode:'mesh' as 'mesh'|'boxes', mesh:null as MeshCollider|null,
  meshPhase:'idle' as 'idle'|'loading'|'ready'|'error', meshError:null as string|null,
  loadPromise:null as Promise<void>|null,
  testSpawn:null as (()=>void)|null,
  listeners:new Set<()=>void>(),
  subscribe(listener:()=>void) {this.listeners.add(listener);return ()=>{this.listeners.delete(listener)}},
  notify() {for(const listener of this.listeners) listener()},
  setEnabled(enabled:boolean) {this.enabled=enabled;this.blocked=null;this.notify()},
  setDebug(debug:boolean) {this.debug=debug;this.notify()},
  setScene(available:boolean) {this.sceneAvailable=available;this.blocked=null;this.notify();if(available&&this.mode==='mesh')void this.loadMesh()},
  setMode(mode:'mesh'|'boxes') {this.mode=mode;this.blocked=null;this.notify();if(mode==='mesh'&&this.sceneAvailable)void this.loadMesh()},
  async loadMesh():Promise<void> {
    if(this.mesh) return
    if(this.loadPromise) return this.loadPromise
    this.meshPhase='loading';this.meshError=null;this.notify()
    this.loadPromise=(async()=>{
      try {
        const response=await fetch(meshBase+'metadata.json')
        if(!response.ok)throw new Error('无法加载 Mesh 描述文件')
        const meta=await response.json()
        if(meta.schema!=='gs-mesh-collider-v1'||meta.scene!=='office_01')throw new Error('Mesh 场景不匹配')
        const asset=await fetch(meshBase+'collider.bin')
        if(!asset.ok)throw new Error('无法加载 V5 Mesh 碰撞资产')
        const bytes=await asset.arrayBuffer()
        const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('')
        if(bytes.byteLength!==meta.bytes||hash!==meta.sha256)throw new Error('Mesh 资产校验失败')
        this.mesh=new MeshCollider(bytes);this.meshPhase='ready'
      } catch(error) {this.meshPhase='error';this.meshError=String(error)}
      finally {this.loadPromise=null;this.notify()}
    })()
    return this.loadPromise
  },
  turn(position:Point2,half:Point2,start:number,end:number,bottom:number,top:number) {
    const result=!this.enabled||!this.sceneAvailable?{yaw:end,blocked:null}:this.mode==='boxes'?constrainRotation(position,half,start,end,bottom,top,this.boxes):this.mesh?this.mesh.turn(position,half,start,end,bottom,top):{yaw:start,blocked:'Mesh 尚未就绪，运动已暂停'}
    if(result.blocked!==this.blocked) {this.blocked=result.blocked;this.notify()}
    return result.yaw
  },
  resolve(start:[number,number],end:[number,number],foot:Footprint,bottom:number,top:number) {
    const result=!this.enabled||!this.sceneAvailable?{position:end,blocked:null}:this.mode==='boxes'?sweepAndSlide(start,end,foot,bottom,top,this.boxes):this.mesh?this.mesh.resolve(start,end,foot,bottom,top):{position:start,blocked:'Mesh 尚未就绪，运动已暂停'}
    if(result.blocked!==this.blocked) {this.blocked=result.blocked;this.notify()}
    return result.position
  },
}
