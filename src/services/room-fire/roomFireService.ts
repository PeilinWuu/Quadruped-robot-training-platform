import { isTauri, invoke } from '@tauri-apps/api/core'
import { FireLocalizer } from './fireLocalization'
import type { FireLocation, FireObservation, FireRegion, Vec3 } from './fireLocalization'

export const fireAsset=(path:string)=>isTauri()?`http://fire.localhost/${path}`:`/room-fire-assets/${path}`
export type RoomFireState={phase:'idle'|'loading'|'ready'|'error';progress:number;time:number;playing:boolean;visible:boolean;char:boolean;error:string|null;recognizing:boolean;visionImage:string|null;visionText:string;visionFrames:number;mapping:boolean;mapViews:number;mapLocations:FireLocation[];mapMessage:string;mapCamera:Vec3|null}
type Bridge={load():Promise<void>;seek(t:number):void;focus(view:string):void;clear():void}
const initial:RoomFireState={phase:'idle',progress:0,time:0,playing:false,visible:true,char:true,error:null,recognizing:false,visionImage:null,visionText:'仅输入当前视口 RGB',visionFrames:0,mapping:false,mapViews:0,mapLocations:[],mapMessage:'等待多视角观察',mapCamera:null}
export class RoomFireService {
 private localizer=new FireLocalizer()
 mapGeneration=0
 state={...initial};private listeners=new Set<()=>void>();bridge:Bridge|null=null
 subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn)}}
 snapshot=()=>this.state
 patch(values:Partial<RoomFireState>){
  if((values.playing===true||values.visible===false)&&(this.state.mapping||this.state.mapViews>0)){
   this.localizer.reset();this.mapGeneration++
   values={...values,mapping:false,mapViews:0,mapLocations:[],mapMessage:'火场变化，已清空静态多视角记录'}
  }
  this.state={...this.state,...values};this.listeners.forEach(fn=>fn())
 }
 async load(){if(!this.bridge||this.state.phase==='loading')return;this.patch({phase:'loading',error:null,progress:0});try{await this.bridge.load();this.patch({phase:'ready',time:0,playing:true})}catch(e){this.patch({phase:'error',error:String(e),playing:false})}}
 seek(t:number){this.clearMap();this.invalidate();this.bridge?.seek(Math.max(0,Math.min(24,t)));this.patch({playing:false})}
 focus(view:string){this.invalidate();this.bridge?.focus(view)}
 invalidate(){this.visionGeneration++;this.patch({visionImage:null})}
 reset(){this.localizer.reset();this.mapGeneration++;this.visionGeneration++;this.patch({...initial})}
 visionGeneration=0
 toggleVision(){this.visionGeneration++;this.patch({recognizing:!this.state.recognizing,visionImage:null,visionText:'等待下一张 RGB…'})}
 beginMapping(){if(this.state.phase!=='ready'||!this.state.visible)return;this.seek(this.state.time);this.patch({mapping:true,recognizing:true,mapMessage:'已暂停火场；移动到至少三个位置观察同一火焰区域'})}
 clearMap(){this.localizer.reset();this.mapGeneration++;this.patch({mapping:false,mapViews:0,mapLocations:[],mapMessage:'记录已清空',mapCamera:null})}
 recordObservation(observation:FireObservation,epoch:number){
  if(epoch!==this.mapGeneration||!this.state.mapping||!this.state.recognizing||this.state.playing||!this.state.visible||Math.abs(observation.time-this.state.time)>.01)return
  this.localizer.observe(observation)
  this.patch({mapViews:this.localizer.views,mapLocations:this.localizer.locations.map(p=>({...p})),mapMessage:this.localizer.lastMessage})
 }
 exportMap(){return this.localizer.export()}
 async infer(rgb:string):Promise<{image:string;regionCount:number;inferenceMs:number;regions?:FireRegion[]}>{
  if(isTauri())return invoke('fire_infer',{rgb})
  const r=await fetch('/room-fire-infer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rgb,includeRegions:true})});if(!r.ok)throw Error('RGB 推理服务不可用');return r.json()
 }
}
export const roomFireService=new RoomFireService()
