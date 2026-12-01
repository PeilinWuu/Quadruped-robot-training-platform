import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { robotCollisionService as c } from './robotCollisionService'
beforeEach(()=>{c.enabled=true;c.mode='mesh';c.sceneAvailable=true;c.mesh=null;c.loadPromise=null;c.meshPhase='idle';c.blocked=null;c.meshError=null})
afterEach(()=>{vi.unstubAllGlobals();c.sceneAvailable=false})
it('holds movement and rotation until the mesh is ready, but permits explicit disable',()=>{
  expect(c.resolve([0,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)).toEqual([0,0])
  expect(c.turn([0,0],[.38,.18],0,1,.05,.55)).toBe(0)
  c.setEnabled(false)
  expect(c.resolve([0,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)).toEqual([1,0])
})
it('reports asset failure and supports retry without falling back silently',async()=>{
  const fetch=vi.fn().mockResolvedValue({ok:false})
  vi.stubGlobal('fetch',fetch)
  await c.loadMesh()
  expect(c.meshPhase).toBe('error');expect(c.meshError).toContain('描述文件')
  await c.loadMesh();expect(fetch).toHaveBeenCalledTimes(2)
  expect(c.resolve([0,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)).toEqual([0,0])
})
it('does not apply office mesh to an unloaded or different scene',()=>{
  c.setScene(false)
  expect(c.resolve([0,0],[1,0],{half:[.38,.18],yaw:0},.05,.55)).toEqual([1,0])
})
