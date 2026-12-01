import * as pc from 'playcanvas'
import {GSplatRelighting} from 'playcanvas/scripts/esm/gsplat/gsplat-relighting.mjs'
import {createHoudiniVolume} from './houdiniVolume'
import {createGsDamage} from './gsDamage.js'
import {roomFireService as service,fireAsset} from '../../../services/room-fire/roomFireService'
import type {GaussianDepthCapture} from '../depth/GaussianDepthCapture'
import {loadRoomThermal} from './roomThermal'
import {thermalPreview} from '../thermal/thermalPreview'
import {FireLocationOverlay} from './FireLocationOverlay'

export class RoomFireRuntime {
 private app:pc.Application;private camera:pc.Entity;private layer:pc.Layer;private depth:GaussianDepthCapture;private canvas:HTMLCanvasElement
 private volume:Awaited<ReturnType<typeof createHoudiniVolume>>|null=null
 private damage:any=null;private relight:any=null;private proxy:pc.Entity|null=null;private proxyAsset:pc.Asset|null=null;private proxyMaterial:pc.StandardMaterial|null=null
 private lights:Array<{id:number;entity:pc.Entity}>=[];private controller:AbortController|null=null
 private time=0;private notifyAt=0;private inFlight=false;private lastDetect=0;private disposed=false;private generation=0
 private mapPoseAt=0
 private mapOverlay:FireLocationOverlay
 constructor(app:pc.Application,camera:pc.Entity,layer:pc.Layer,depth:GaussianDepthCapture,canvas:HTMLCanvasElement){
  this.app=app;this.camera=camera;this.layer=layer;this.depth=depth;this.canvas=canvas
  this.mapOverlay=new FireLocationOverlay(canvas)
  app.on('postrender',this.capture,this)
  canvas.addEventListener('pointerdown',this.invalidate);canvas.addEventListener('keydown',this.invalidate)
 }
 private invalidate=()=>service.invalidate()
 get active(){return !!this.volume&&service.state.visible}
 async load(){
  this.clear(true);const controller=new AbortController();this.controller=controller
  service.patch({phase:'loading',progress:0})
  try{
   const volume=await createHoudiniVolume(this.app,this.layer,fireAsset('room/volume-patches/'),{signal:controller.signal,onProgress:n=>service.patch({progress:n*.9})})
   if(controller.signal.aborted){volume.dispose();return}
   this.volume=volume
   for(const [k,v]of Object.entries({uLookdev:1,uEmission:.5,uSmoke:7,uShadow:1}))volume.material.setParameter(k,v)
   this.damage=await createGsDamage(this.app,fireAsset('room/'))
   if(controller.signal.aborted){this.clear();return}
   // Same lighting proxy and per-object lights as the validated room-fire preview.
   if(!this.camera.script)this.camera.addComponent('script')
   this.relight=this.camera.script!.create(GSplatRelighting)
   this.relight.update();this.relight.enabled=false
   const asset=new pc.Asset('Room fire lighting proxy','container',{url:fireAsset('lighting-proxy.glb')});this.proxyAsset=asset;this.app.assets.add(asset)
   await new Promise<void>((resolve,reject)=>{asset.ready(()=>resolve());asset.on('error',reject);this.app.assets.load(asset)})
   if(controller.signal.aborted){this.clear();return}
   this.proxy=(asset.resource as any).instantiateRenderEntity()
   const mat=new pc.StandardMaterial();this.proxyMaterial=mat;mat.diffuse=new pc.Color(.5,.5,.5);mat.emissive=new pc.Color(.735357,.735357,.735357);mat.cull=pc.CULLFACE_NONE;this.relight.configureMaterial(mat)
   for(const r of this.proxy!.findComponents('render') as pc.RenderComponent[]){r.layers=[this.relight.layer.id];for(const mi of r.meshInstances){mi.material=mat;mi.castShadow=false}}
   this.app.root.addChild(this.proxy!)
   const response=await fetch(fireAsset('room/solid-debug.json'),{signal:controller.signal});if(!response.ok)throw Error('火场表面位置资源不可用');const geometry=await response.json()
   const centers=new Map<number,{sum:number[];n:number}>()
   geometry.position.forEach((p:number[],i:number)=>{const id=geometry.owner[i];const c=centers.get(id)??{sum:[0,0,0],n:0};p.forEach((v,j)=>c.sum[j]+=v);c.n++;centers.set(id,c)})
   for(const item of volume.meta.gsNative.roomFire.events.filter((o:{id:number})=>o.id<150||[437,438].includes(o.id))){
    const c=centers.get(item.id);if(!c)continue;const entity=new pc.Entity('Room fire light '+item.id)
    entity.addComponent('light',{type:'omni',color:new pc.Color(1,.32,.075),intensity:0,range:1.6,castShadows:false,layers:[this.relight.layer.id]})
    entity.setPosition(c.sum[0]/c.n,c.sum[1]/c.n+.22,c.sum[2]/c.n);this.app.root.addChild(entity);this.lights.push({id:item.id,entity})
   }
   const thermal=await loadRoomThermal(volume.meta,controller.signal)
   if(controller.signal.aborted){this.clear();return}
   thermalPreview.roomSource=()=>thermal.snapshot(this.time)
   this.seek(0);service.patch({progress:1,phase:'ready',error:null})
  }catch(error){this.clear(true);throw error}
 }
 seek(seconds:number){service.clearMap();thermalPreview.clear();this.time=seconds;this.applyTime();service.patch({time:this.time})}
 private applyTime(){
  if(!this.volume)return
  const progress=this.time/24,rows=this.volume.meta.gsNative.rows,x=progress*(rows.length-1),j=Math.floor(x),k=Math.min(j+1,rows.length-1)
  this.volume.seek(progress);this.damage?.seek(rows[Math.round(x)].solidIndex);this.damage?.setMode(service.state.char&&service.state.visible?'char':'off')
  this.volume.material.setParameter('uFireOrigin',rows[Math.round(x)].centroid)
  for(const light of this.lights){const a=rows[j].objects.find((o:{id:number})=>o.id===light.id)?.hrrW??0,b=rows[k].objects.find((o:{id:number})=>o.id===light.id)?.hrrW??0;light.entity.light!.intensity=.65*(1-Math.exp(-(a+(b-a)*(x-j))/65000));light.entity.enabled=service.state.visible}
 }
 update(dt:number){
  if(!this.volume)return
  if(service.state.playing){this.time=Math.min(24,this.time+dt);if(this.time===24)service.patch({playing:false})}
  this.applyTime();this.volume.entity.enabled=service.state.visible
  if(this.relight){this.relight.enabled=service.state.visible;this.proxy!.enabled=service.state.visible;if(this.relight.enabled)this.relight.update()}
  this.notifyAt+=dt;if(this.notifyAt>.15){service.patch({time:this.time});this.notifyAt=0}
 }
 syncDepth(){
  if(!this.volume)return
  const m=this.volume.material;m.setParameter('uDepth',this.depth.texture);m.setParameter('uDepthOn',this.depth.active?1:0);m.setParameter('uFarClip',this.camera.camera!.farClip);m.setParameter('uViewport',[this.app.graphicsDevice.width,this.app.graphicsDevice.height])
 }
 private capture(){
  const s=service.state
  if(s.mapping){
   this.mapOverlay.update({world:Array.from(this.camera.getWorldTransform().data),projection:Array.from(this.camera.camera!.projectionMatrix.data),width:640,height:360,content:{x:0,y:0,width:640,height:360}},s.mapLocations,
    `火场已暂停 · ${s.mapViews} 个观察位置\n${s.mapMessage}\n虚线仅为候选投影，不表示遮挡关系。`,true)
  }else this.mapOverlay.hide()
  if(service.state.mapping&&performance.now()-this.mapPoseAt>150){
   this.mapPoseAt=performance.now();const p=this.camera.getPosition();service.patch({mapCamera:[p.x,p.y,p.z]})
  }
  if(this.disposed||!service.state.recognizing||this.inFlight||document.hidden||performance.now()-this.lastDetect<40)return
  this.inFlight=true;const version=service.visionGeneration,gen=this.generation,start=performance.now()
  const buffer=document.createElement('canvas');buffer.width=640;buffer.height=360
  const ctx=buffer.getContext('2d')!,scale=Math.min(640/this.canvas.width,360/this.canvas.height),w=this.canvas.width*scale,h=this.canvas.height*scale
  ctx.fillStyle='black';ctx.fillRect(0,0,640,360);ctx.drawImage(this.canvas,(640-w)/2,(360-h)/2,w,h)
  // Snapshot pose synchronously with RGB, never use the camera pose at response time.
  const mapEpoch=service.mapGeneration,mapping=service.state.mapping&&!service.state.playing
  const observation={camera:{world:Array.from(this.camera.getWorldTransform().data),projection:Array.from(this.camera.camera!.projectionMatrix.data),width:640,height:360,content:{x:(640-w)/2,y:(360-h)/2,width:w,height:h}},time:this.time,capturedAt:start}
  const surfaceRead=mapping?this.depth.observationDepth():Promise.resolve(null)
  const rgb=buffer.toDataURL('image/jpeg',.92)
  void service.infer(rgb).then(async result=>{
   if(!this.disposed&&gen===this.generation&&mapping){
    const surface=await surfaceRead
    const aligned=surface&&surface.cameraWorld.every((v,i)=>Math.abs(v-observation.camera.world[i])<1e-4)
    if(Array.isArray(result.regions)&&aligned)service.recordObservation({...observation,regions:result.regions,surfaceDepth:surface},mapEpoch)
    else if(Array.isArray(result.regions)&&mapEpoch===service.mapGeneration)service.patch({mapMessage:'本帧缺少同步 GS 遮挡深度，暂不加入定位'})
    else if(mapEpoch===service.mapGeneration)service.patch({mapMessage:'识别服务未提供区域轮廓，请更新推理服务；未生成空间坐标'})
   }
   const image=new Image();image.src=result.image;await image.decode()
   if(this.disposed||gen!==this.generation||version!==service.visionGeneration||!service.state.recognizing)return
   const elapsed=performance.now()-start
   service.patch({visionImage:result.image,visionFrames:service.state.visionFrames+1,visionText:`${result.regionCount} 个区域 · 延迟 ${Math.round(elapsed)}ms · 模型 ${Math.round(result.inferenceMs)}ms · ${service.state.visionFrames+1} 帧`})
  }).catch(error=>{if(gen===this.generation)service.patch({recognizing:false,visionImage:null,visionText:String(error),error:'RGB 识别失败：'+String(error)})}).finally(()=>{this.inFlight=false;this.lastDetect=performance.now()})
 }
 clear(preserveLoading=false){
  this.mapOverlay.hide()
  thermalPreview.roomSource=null;thermalPreview.clear()
  this.generation++;service.invalidate();this.controller?.abort();this.controller=null
  this.damage?.dispose();this.damage=null;this.volume?.dispose();this.volume=null
  this.lights.forEach(x=>x.entity.destroy());this.lights=[];this.proxy?.destroy();this.proxy=null
  this.proxyAsset?.unload();if(this.proxyAsset)this.app.assets.remove(this.proxyAsset);this.proxyAsset=null;this.proxyMaterial?.destroy();this.proxyMaterial=null
  if(this.relight){this.relight.enabled=false;this.camera.script?.destroy('gsplatRelighting');this.relight=null}
  if(preserveLoading)service.patch({playing:false,recognizing:false,visionImage:null});else service.reset()
 }
 dispose(){this.disposed=true;this.clear();this.mapOverlay.dispose();this.app.off('postrender',this.capture,this);this.canvas.removeEventListener('pointerdown',this.invalidate);this.canvas.removeEventListener('keydown',this.invalidate);service.bridge=null}
}
