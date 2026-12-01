import {describe,it,expect} from 'vitest'
import { FireLocalizer,bearingAt,intersect,maskEvidence,projectFirePoint } from './fireLocalization'
import type { FireCamera,FireRegion,Vec3 } from './fireLocalization'
import { RoomFireService } from './roomFireService'

function camera(origin:Vec3,letterbox=false):FireCamera{
 return {world:[1,0,0,0,0,1,0,0,0,0,1,0,...origin,1],projection:[1,0,0,0,0,16/9,0,0,0,0,-1,-1,0,0,-.06,0],width:640,height:360,
  content:letterbox?{x:140,y:0,width:360,height:360}:{x:0,y:0,width:640,height:360}}
}
function region(c:FireCamera,target:Vec3):FireRegion{
 const [dx,dy,dz]=target.map((x,i)=>x-c.world[12+i]),b=c.content
 const x=b.x+(dx/-dz*c.projection[0]+1)*b.width/2,y=b.y+(1-dy/-dz*c.projection[5])*b.height/2
 return {confidence:.9,polygon:[[x-5,y-5],[x+5,y-5],[x+5,y+5],[x-5,y+5]]}
}
const target:Vec3=[.2,1.2,-4]
function observation(origin:Vec3,time=5){const c=camera(origin);return {camera:c,regions:[region(c,target)],time,capturedAt:123}}
describe('RGB-only fire bearing localization',()=>{
 it('undoes letterboxing and uses camera-forward -Z with Y up',()=>{
  const c=camera([2,1,3],true)
  expect(bearingAt(c,320,180)?.direction).toEqual([0,0,-1])
  expect(bearingAt(c,320,90)!.direction[1]).toBeGreaterThan(0)
  expect(bearingAt(c,100,180)).toBeNull()
  // Camera yaw 90 degrees: centre ray points along -X, not world -Z.
  c.world=[0,0,-1,0,0,1,0,0,1,0,0,0,2,1,3,1]
  expect(bearingAt(c,320,180)?.direction).toEqual([-1,0,0])
 })
 it('needs three displaced views, recovers a known 3D target and deduplicates',()=>{
  const m=new FireLocalizer()
  m.observe(observation([-1,1,0]));m.observe(observation([0,1,0]));expect(m.locations).toHaveLength(0)
  m.observe(observation([1,1,0]));expect(m.locations).toHaveLength(1)
  m.locations[0].position.forEach((v,i)=>expect(v).toBeCloseTo(target[i],6))
  expect(m.locations[0].radius).toBeGreaterThanOrEqual(.3)
  m.observe(observation([1.5,1,0]));expect(m.locations).toHaveLength(1);expect(m.locations[0].views).toBe(4)
 })
 it('does not fabricate depth from repeated views or parallel/behind-camera rays',()=>{
  const m=new FireLocalizer();for(let i=0;i<5;i++)m.observe(observation([0,1,0]));expect(m.views).toBe(1);expect(m.locations).toHaveLength(0)
  const a={origin:[0,0,0] as Vec3,direction:[0,0,-1] as Vec3,confidence:1}
  expect(intersect(a,{...a,origin:[1,0,0]})).toBeNull()
  expect(intersect(a,{...a,origin:[1,0,0],direction:[.707,0,-.707]})).toBeNull()
 })
 it('uses scene depth only as an upper bound, rejecting intersections behind geometry',()=>{
  const m=new FireLocalizer()
  for(const x of [-1,0,1])m.observe({...observation([x,1,0]),surfaceDepth:{width:1,height:1,values:[2]}})
  expect(m.locations).toHaveLength(0)
  m.reset()
  for(const x of [-1,0,1])m.observe({...observation([x,1,0]),surfaceDepth:{width:1,height:1,values:[8]}})
  expect(m.locations).toHaveLength(1)
  // Target stays at z=-4; never projected to the background surface at z=-8.
  expect(m.locations[0].position[2]).toBeCloseTo(-4)
  m.reset()
  for(const x of [-1,0,1])m.observe({...observation([x,1,0]),surfaceDepth:{width:1,height:1,values:[0]}})
  expect(m.views).toBe(0)
 })
 it('rejects ambiguous competing detections, boundary regions and nonfinite data',()=>{
  const m=new FireLocalizer()
  for(const x of [-1,0,1]){const o=observation([x,1,0]);o.regions.push(o.regions[0]);m.observe(o)}
  expect(m.locations).toHaveLength(0)
  m.reset();const o=observation([0,1,0]);o.regions=[{confidence:.9,polygon:[[0,0],[20,0],[20,20]]}];m.observe(o);expect(m.views).toBe(0)
  expect(bearingAt(camera([0,0,0]),NaN,180)).toBeNull()
 })
 it('clears old locations when the fire time changes',()=>{
  const m=new FireLocalizer();for(const x of [-1,0,1])m.observe(observation([x,1,0]))
  expect(m.locations).toHaveLength(1);m.observe(observation([2,1,0],6));expect(m.locations).toHaveLength(0);expect(m.views).toBe(1)
 })
 it('keeps multiple sufficiently separated fire regions separate',()=>{
  const m=new FireLocalizer(),other:Vec3=[-1,1,-3]
  for(const x of [-1,0,1]){const o=observation([x,1,0]);o.regions.push(region(o.camera,other));m.observe(o)}
  expect(m.locations).toHaveLength(2)
 })
 it('requires full-mask support even when concave polygon centres triangulate',()=>{
  const m=new FireLocalizer()
  for(const x of [-1,0,1]){
   const o=observation([x,1,0]),q=projectFirePoint(o.camera,target)!
   o.regions=[{confidence:.9,polygon:[[-10,-10],[10,-10],[10,10],[3,10],[3,-3],[-3,-3],[-3,10],[-10,10]].map(([u,v])=>[q.x+u,q.y+v])}]
   m.observe(o)
  }
  expect(m.views).toBe(3);expect(m.locations).toHaveLength(0)
 })
 it('retires a candidate after two displaced visible misses, not one missed detection',()=>{
  const m=new FireLocalizer()
  for(const x of [-1,0,1])m.observe({...observation([x,1,0]),surfaceDepth:{width:1,height:1,values:[8]}})
  const miss=(x:number)=>({...observation([x,1,0]),regions:[],surfaceDepth:{width:1,height:1,values:[8]}})
  m.observe(miss(1.5));expect(m.locations).toHaveLength(1)
  m.observe(miss(2));expect(m.locations).toHaveLength(0);expect(m.views).toBe(5)
 })
 it('does not treat occlusion, unknown depth or off-screen as negative evidence',()=>{
  const m=new FireLocalizer();for(const x of [-1,0,1])m.observe(observation([x,1,0]))
  for(const [x,z]of [[1.5,2],[2,0],[2.5,NaN]]){
   const o={...observation([x,1,0]),regions:[],surfaceDepth:{width:1,height:1,values:[z]}}
   expect(maskEvidence(o,target)).toBe('unknown');m.observe(o)
  }
  expect(m.locations).toHaveLength(1)
  expect(maskEvidence({...observation([0,1,0]),regions:[]},target)).toBe('unknown')
  expect(projectFirePoint(camera([0,1,0]),[0,1,4])).toBeNull()
  const c=camera([0,1,0],true),q=projectFirePoint(c,target)!,r=bearingAt(c,q.x,q.y)!
  const second=camera([1,1,0]),t=projectFirePoint(second,target)!
  expect(intersect(r,bearingAt(second,t.x,t.y)!)![2]).toBeCloseTo(-4)
 })
})
describe('mapping session lifecycle',()=>{
 it('pauses the fire and rejects old responses after clear, playback and scene reset',()=>{
  const s=new RoomFireService();s.patch({phase:'ready',time:5,playing:true});s.beginMapping()
  expect(s.state.playing).toBe(false);expect(s.state.mapping).toBe(true)
  const epoch=s.mapGeneration
  s.recordObservation(observation([-1,1,0]),epoch);expect(s.state.mapViews).toBe(1)
  s.clearMap();s.recordObservation(observation([0,1,0]),epoch);expect(s.state.mapViews).toBe(0)
  s.beginMapping();s.recordObservation(observation([0,1,0]),s.mapGeneration);s.patch({playing:true});expect(s.state.mapping).toBe(false);expect(s.state.mapViews).toBe(0)
  s.beginMapping();const old=s.mapGeneration;s.reset();s.recordObservation(observation([1,1,0]),old);expect(s.state.mapViews).toBe(0)
 })
 it('accepts a capture pose despite later view invalidation, but not after stopping vision',()=>{
  const s=new RoomFireService();s.patch({phase:'ready',time:5});s.beginMapping();const epoch=s.mapGeneration
  s.invalidate();s.recordObservation(observation([-1,1,0]),epoch);expect(s.state.mapViews).toBe(1)
  s.toggleVision();s.recordObservation(observation([0,1,0]),epoch);expect(s.state.mapViews).toBe(1)
 })
})
