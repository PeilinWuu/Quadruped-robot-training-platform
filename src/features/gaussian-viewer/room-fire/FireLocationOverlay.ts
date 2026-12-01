import {projectFirePoint} from '../../../services/room-fire/fireLocalization'
import type {FireCamera,FireLocation} from '../../../services/room-fire/fireLocalization'

// DOM annotations never enter canvas RGB or feed back into YOLO. Reproject using
// the live camera, not the delayed detection image. These are unoccluded guides.
export class FireLocationOverlay {
 private root=document.createElement('div')
 private badge=document.createElement('div')
 private markers=new Map<number,{ring:HTMLDivElement;label:HTMLSpanElement}>()
 private parent:HTMLElement
 private originalPosition:string
 private changedPosition:boolean
 private canvas:HTMLCanvasElement
 constructor(canvas:HTMLCanvasElement){
  this.canvas=canvas
  this.parent=canvas.parentElement!
  this.originalPosition=this.parent.style.position
  this.changedPosition=getComputedStyle(this.parent).position==='static'
  if(this.changedPosition)this.parent.style.position='relative'
  this.root.style.cssText='position:absolute;pointer-events:none;overflow:hidden;z-index:10;display:none'
  this.root.setAttribute('aria-label','三维火情候选投影')
  this.badge.style.cssText='position:absolute;left:12px;top:12px;max-width:55%;padding:8px 12px;background:#101824e8;color:#ffe1ae;font:13px/1.5 system-ui;border-radius:6px;white-space:pre-line'
  this.root.append(this.badge);this.parent.append(this.root)
 }
 update(camera:FireCamera,locations:FireLocation[],message:string,enabled:boolean){
  this.root.style.display=enabled?'block':'none';if(!enabled)return
  const w=this.canvas.clientWidth,h=this.canvas.clientHeight
  Object.assign(this.root.style,{left:`${this.canvas.offsetLeft}px`,top:`${this.canvas.offsetTop}px`,width:`${w}px`,height:`${h}px`})
  if(this.badge.textContent!==message)this.badge.textContent=message
  const ids=new Set(locations.map(p=>p.id))
  for(const [id,m]of this.markers)if(!ids.has(id)){m.ring.remove();this.markers.delete(id)}
  for(const p of locations){
   let m=this.markers.get(p.id)
   if(!m){
    const ring=document.createElement('div'),label=document.createElement('span')
    ring.style.cssText='position:absolute;border:2px dashed #ffba58;border-radius:50%;background:#ffab3510;transform:translate(-50%,-50%)'
    label.style.cssText='position:absolute;left:50%;bottom:100%;transform:translateX(-50%);white-space:nowrap;background:#24201bdd;color:#ffdb9e;padding:3px 6px;font:12px system-ui;border-radius:3px'
    ring.append(label);this.root.append(ring);m={ring,label};this.markers.set(p.id,m)
   }
   const q=projectFirePoint(camera,p.position)
   m.ring.style.display=q?'block':'none';if(!q)continue
   const c=camera.content
   const rx=Math.min(w/3,Math.max(12,p.radius/q.depth*camera.projection[0]*w/2))
   const ry=Math.min(h/3,Math.max(12,p.radius/q.depth*camera.projection[5]*h/2))
   Object.assign(m.ring.style,{left:`${(q.x-c.x)/c.width*w}px`,top:`${(q.y-c.y)/c.height*h}px`,width:`${rx*2}px`,height:`${ry*2}px`})
   m.label.textContent=`F${p.id} 候选 · ${p.views} 视角 · 范围约 ${p.radius.toFixed(1)} m`
  }
 }
 hide(){this.root.style.display='none'}
 dispose(){this.root.remove();if(this.changedPosition)this.parent.style.position=this.originalPosition}
}
