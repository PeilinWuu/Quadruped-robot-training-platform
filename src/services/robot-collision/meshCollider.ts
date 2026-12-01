import type { Footprint, Point2 } from './collisionMath'
type V3 = [number, number, number]
export interface MeshHit { time: number; triangle: number; initial: boolean }

/** Continuous triangle/OBB SAT. BVH only rejects candidates; no voxel approximation. */
export class MeshCollider {
  lastHit:MeshHit|null=null
  readonly vertices: Float32Array
  readonly faces: Uint32Array
  private bounds: Float32Array
  private nodes: Uint32Array
  readonly triangleCount: number
  constructor(buffer: ArrayBuffer) {
    if(buffer.byteLength<16) throw new Error('Mesh 文件头无效')
    const h = new Uint32Array(buffer, 0, 4)
    if(h[0]!==0x3543564D || !h[1] || !h[2] || !h[3] || buffer.byteLength!==16+h[1]*12+h[2]*12+h[3]*40) throw new Error('Mesh 文件长度或格式无效')
    this.vertices = new Float32Array(buffer, 16, h[1]*3)
    this.faces = new Uint32Array(buffer, 16+h[1]*12, h[2]*3)
    this.bounds = new Float32Array(buffer, 16+h[1]*12+h[2]*12)
    this.nodes = new Uint32Array(buffer, 16+h[1]*12+h[2]*12)
    this.triangleCount = h[2]
  }
  private candidates(lo: V3, hi: V3): number[] {
    const stack=[0], ids:number[]=[]
    while(stack.length) {
      const n=stack.pop()!*10, b=this.bounds
      if(b[n]>hi[0]||b[n+1]>hi[1]||b[n+2]>hi[2]||b[n+3]<lo[0]||b[n+4]<lo[1]||b[n+5]<lo[2]) continue
      const count=this.nodes[n+9]
      if(count) for(let i=this.nodes[n+8];i<this.nodes[n+8]+count;i++) ids.push(i)
      else stack.push(this.nodes[n+6],this.nodes[n+7])
    }
    return ids
  }
  sweep(start:Point2,end:Point2,foot:Footprint,bottom:number,top:number):MeshHit|null {
    const c=Math.cos(foot.yaw),s=Math.sin(foot.yaw), hx=foot.half[0], hz=foot.half[1]
    const ex=Math.abs(c)*hx+Math.abs(s)*hz, ez=Math.abs(s)*hx+Math.abs(c)*hz
    const ids=this.candidates([Math.min(start[0],end[0])-ex,bottom,Math.min(start[1],end[1])-ez], [Math.max(start[0],end[0])+ex,top,Math.max(start[1],end[1])+ez])
    const dx=end[0]-start[0], dz=end[1]-start[1], velocity:V3=[c*dx+s*dz,0,-s*dx+c*dz]
    const half:V3=[hx,(top-bottom)/2,hz], y=(top+bottom)/2
    let nearest:MeshHit|null=null
    for(const id of ids) {
      const t:V3[]=[]
      for(let j=0;j<3;j++) {
        const k=this.faces[id*3+j]*3,x=this.vertices[k]-start[0],z=this.vertices[k+2]-start[1]
        t.push([c*x+s*z,this.vertices[k+1]-y,-s*x+c*z])
      }
      const edges=t.map((p,i)=>p.map((v,j)=>t[(i+1)%3][j]-v) as V3)
      const cross=(a:V3,b:V3):V3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
      const axes:V3[]=[[1,0,0],[0,1,0],[0,0,1],cross(edges[0],edges[1])]
      for(const e of edges) axes.push([0,e[2],-e[1]],[-e[2],0,e[0]],[e[1],-e[0],0])
      let enter=-Infinity,exit=Infinity,overlap=true,miss=false
      for(const a of axes) {
        if(a[0]*a[0]+a[1]*a[1]+a[2]*a[2]<1e-20) continue
        const dot=(v:V3)=>a[0]*v[0]+a[1]*v[1]+a[2]*v[2]
        const p=t.map(dot),r=Math.abs(a[0])*half[0]+Math.abs(a[1])*half[1]+Math.abs(a[2])*half[2]
        const lower=Math.min(...p)-r,upper=Math.max(...p)+r,v=dot(velocity)
        if(lower>0||upper<0) overlap=false
        if(Math.abs(v)<1e-14) {if(lower>0||upper<0){miss=true;break}}
        else {enter=Math.max(enter,Math.min(lower/v,upper/v));exit=Math.min(exit,Math.max(lower/v,upper/v))}
        if(enter>exit){miss=true;break}
      }
      if(!miss&&exit>=0&&enter<=1) {
        const time=Math.max(0,enter)
        if(!nearest||time<nearest.time) nearest={time,triangle:id,initial:overlap}
        if(overlap) return nearest
      }
    }
    return nearest
  }
  resolve(start:Point2,end:Point2,foot:Footprint,bottom:number,top:number) {
    const hit=this.sweep(start,end,foot,bottom,top)
    this.lastHit=hit
    const distance=Math.hypot(end[0]-start[0],end[1]-start[1])
    const t=hit?Math.max(0,hit.time-.002/Math.max(distance,.002)):1
    return {position:[start[0]+(end[0]-start[0])*t,start[1]+(end[1]-start[1])*t] as Point2,blocked:hit?(hit.initial?'Mesh 起点相交（请移到测试起点）':'V5 Mesh 三角面'):null}
  }
  turn(position:Point2,half:Point2,start:number,end:number,bottom:number,top:number) {
    const steps=Math.max(1,Math.ceil(Math.abs(end-start)/.01)),delta=(end-start)/steps
    let yaw=start
    for(let i=0;i<steps;i++) {
      const margin=Math.hypot(...half)*Math.abs(delta)/2
      const hit=this.sweep(position,position,{half:[half[0]+margin,half[1]+margin],yaw:yaw+delta/2},bottom,top)
      this.lastHit=hit
      if(hit) return {yaw,blocked:'V5 Mesh 转向受阻'}
      yaw+=delta
    }
    return {yaw:end,blocked:null}
  }
}
