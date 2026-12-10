// Presentation-only state. Never reads or mutates the Episode or sensor poses.
export class DemoOrbit {
  constructor(){this.reset();}
  reset(kitchen=false){this.target=kitchen?[9.1,.9,-6.8]:[4.8,1,-4];this.yaw=kitchen?-.785:1.1;this.pitch=kitchen?.65:.42;this.distance=kitchen?2.2:3.5;}
  rotate(dx,dy){this.yaw-=dx*.006;this.pitch=Math.max(-1.4,Math.min(1.4,this.pitch+dy*.006));}
  zoom(delta){this.distance=Math.max(.35,Math.min(20,this.distance*Math.exp(Math.max(-200,Math.min(200,delta))*.002)));}
  pan(dx,dy){const scale=this.distance*.0015;this.target[0]-=Math.cos(this.yaw)*dx*scale;this.target[2]+=Math.sin(this.yaw)*dx*scale;this.target[1]+=dy*scale;}
  focus(position){this.target=[...position];}
  setPose(position,target){
    this.target=[...target];
    const dx=position[0]-target[0],dy=position[1]-target[1],dz=position[2]-target[2];
    this.distance=Math.max(.35,Math.hypot(dx,dy,dz));
    this.pitch=Math.max(-1.4,Math.min(1.4,Math.asin(Math.max(-1,Math.min(1,dy/this.distance)))));
    this.yaw=Math.atan2(dx,dz);
  }
  pose(){const c=Math.cos(this.pitch);return {position:[this.target[0]+Math.sin(this.yaw)*c*this.distance,this.target[1]+Math.sin(this.pitch)*this.distance,this.target[2]+Math.cos(this.yaw)*c*this.distance],target:[...this.target]};}
}
export function attachOrbit(canvas,orbit,onChange=()=>{}) {
  const abort=new AbortController(),options={signal:abort.signal};let pointer=null;
  canvas.addEventListener('contextmenu',e=>e.preventDefault(),options);
  canvas.addEventListener('pointerdown',e=>{if(pointer)return;pointer={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.button!==0||e.shiftKey};canvas.setPointerCapture(e.pointerId);canvas.focus();},options);
  canvas.addEventListener('pointermove',e=>{if(!pointer||e.pointerId!==pointer.id)return;const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;pointer.pan?orbit.pan(dx,dy):orbit.rotate(dx,dy);pointer.x=e.clientX;pointer.y=e.clientY;onChange();},options);
  const end=e=>{if(pointer?.id===e.pointerId)pointer=null;};
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,end,options);
  canvas.addEventListener('wheel',e=>{e.preventDefault();orbit.zoom(e.deltaY);onChange();},{...options,passive:false});
  canvas.addEventListener('keydown',e=>{const actions={ArrowLeft:()=>orbit.rotate(-20,0),ArrowRight:()=>orbit.rotate(20,0),ArrowUp:()=>orbit.rotate(0,-20),ArrowDown:()=>orbit.rotate(0,20),'+':()=>orbit.zoom(-80),'-':()=>orbit.zoom(80)};if(actions[e.key]){e.preventDefault();actions[e.key]();onChange();}},options);
  return ()=>abort.abort();
}
