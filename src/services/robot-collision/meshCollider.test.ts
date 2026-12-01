import { describe, expect, it } from 'vitest'
import { MeshCollider } from './meshCollider'
function collider(triangles:number[][]) {
  const n=triangles.length,b=new ArrayBuffer(16+n*36+n*12+40),head=new Uint32Array(b,0,4)
  head.set([0x3543564D,n*3,n,1])
  const v=new Float32Array(b,16,n*9);v.set(triangles.flat())
  new Uint32Array(b,16+n*36,n*3).set(Array.from({length:n*3},(_,i)=>i))
  const bounds=new Float32Array(b,16+n*48,10),nodes=new Uint32Array(b,16+n*48,10)
  for(let a=0;a<3;a++){const values=Array.from(v).filter((_,i)=>i%3===a);bounds[a]=Math.min(...values);bounds[a+3]=Math.max(...values)}
  nodes[9]=n
  return new MeshCollider(b)
}
const wall=()=>collider([[0,-2,-2,0,2,-2,0,0,2]])
describe('Mesh continuous collision',()=>{
  it('stops at a thin triangle even with both endpoints clear',()=>{
    const m=wall(),f={half:[.1,.1] as [number,number],yaw:0}
    expect(m.sweep([-1,0],[-1,0],f,0,.5)).toBeNull()
    expect(m.sweep([1,0],[1,0],f,0,.5)).toBeNull()
    expect(m.sweep([-1,0],[1,0],f,0,.5)?.time).toBeCloseTo(.45)
    expect(m.resolve([-1,0],[1,0],f,0,.5).position[0]).toBeCloseTo(-.102)
  })
  it('handles lateral, diagonal, rotated and reverse movement',()=>{
    const m=wall()
    for(const yaw of [0,.7,Math.PI/2])for(const direction of [-1,1]) {
      const extent=Math.abs(Math.cos(yaw))*.3+Math.abs(Math.sin(yaw))*.1
      const h=m.sweep([-direction,-.1],[direction,.1],{half:[.3,.1],yaw},0,.5)
      expect(h?.time).toBeCloseTo((1-extent)/2)
    }
  })
  it('ignores floor below the obstacle band and catches contained tiny fragments',()=>{
    expect(collider([[-2,0,-2,2,0,-2,0,0,2]]).sweep([-1,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)).toBeNull()
    const h=collider([[0,.2,0,.001,.2,0,0,.201,0]]).sweep([0,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)
    expect(h?.initial).toBe(true)
    expect(h?.time).toBe(0)
  })
  it('blocks angular sweeps before a corner crosses a wall',()=>{
    const result=wall().turn([-.25,0],[.38,.18],Math.PI/2,0,.05,.55)
    expect(result.blocked).not.toBeNull()
    expect(result.yaw).toBeGreaterThan(0)
  })
  it('rejects a corrupted asset',()=>expect(()=>new MeshCollider(new ArrayBuffer(16))).toThrow())
})
