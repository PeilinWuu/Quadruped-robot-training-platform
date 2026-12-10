import * as pc from 'playcanvas';

// Display-only cinematic effects (flickering fire point light, rising embers, sofa scorch decal)
// and smooth 5-shot event-driven camera director. Never reads hidden truth or alters episode state.

const lerp=(a,b,t)=>a+(b-a)*t;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

// Spectator only. Pull the camera in before foreground furniture fills the frame.
export function apartmentTrackingShot(robot,y,forward,geometry,subject=null){
 const [x,z]=robot,[dx,dz]=forward;
 const focus=[x,y+.46,z],side=subject?1.25:.48,back=subject?1.25:2.0;
 let best;
 for(const offset of [side,-side,0]){
  const delta=[-back*dx-offset*dz,subject?.78:.72,-back*dz+offset*dx];
  const length=Math.hypot(...delta),direction=delta.map(v=>v/length);
  let range=length;
  for(const s of [-.23,0,.23]){
   const rayOrigin=[x-s*dz,focus[1],z+s*dx];
   const hit=geometry.raycast(rayOrigin,direction,{near:.03,far:length+.18});
   if(hit)range=Math.min(range,Math.max(.1,hit.distance-.18));
  }
  const position=focus.map((v,i)=>v+range*direction[i]);
  const target=subject?[(x+subject[0])/2,.48,(z+subject[2])/2]:[x+.88*dx,y+.48,z+.88*dz];
  const score=range+(subject&&geometry.visible(position,subject,false,.08)?1:0);
  if(!best||score>best.score)best={position,target,score};
 }
 return best;
}

export function createFireAmbience(app){
 const root=new pc.Entity('Showcase fire ambience');
 app.root.addChild(root);

 // 1. Dynamic flickering warm fire point light
 const light=new pc.Entity('Dynamic fire light');
 light.addComponent('light',{type:'point',color:new pc.Color(1.0,.46,.12),intensity:0,range:5.8,castShadows:false});
 root.addChild(light);

 // 2. Rising glowing ember particles (lightweight pool)
 const emberMat=new pc.StandardMaterial();
 emberMat.diffuse=new pc.Color(1,.62,.16);
 emberMat.emissive=new pc.Color(1.0,.52,.10);
 emberMat.emissiveIntensity=2.6;
 emberMat.useLighting=false;
 emberMat.update();
 const embers=[];
 for(let i=0;i<24;i++){
  const e=new pc.Entity('Ember '+i);
  e.addComponent('render',{type:'sphere',material:emberMat});
  e.setLocalScale(.014,.014,.014);
  e.enabled=false;
  root.addChild(e);
  embers.push({
   entity:e,
   phase:(i*0.371)%1,
   speed:0.42+(i%7)*0.075,
   radius:0.06+(i%5)*0.048,
   angle:(i*2.39996)%(Math.PI*2),
   swirl:1.8+(i%4)*0.65,
  });
 }

 // 3. Subtle radial scorch / char mark on the sofa cushion (builds up while fire burns)
 const charVertex=`attribute vec3 aPosition;attribute vec2 aUv0;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec2 vUv;
 void main(){vUv=aUv0;gl_Position=matrix_viewProjection*matrix_model*vec4(aPosition,1.);}`;
 const charFragment=`precision highp float;varying vec2 vUv;uniform float uChar;uniform float uGlow;
 void main(){
  vec2 d=(vUv-.5)*2.;
  float r=length(d);
  if(r>1.)discard;
  float n=sin(d.x*11.+d.y*7.)*.12+cos(d.x*19.-d.y*13.)*.08;
  float mask=smoothstep(1.,.18,r+n)*uChar;
  vec3 soot=vec3(.04,.032,.028);
  vec3 ember=vec3(1.,.34,.05)*smoothstep(.65,.05,r)*uGlow*.65;
  gl_FragColor=vec4(soot+ember,clamp(mask*.82,0.,.82));
 }`;
 const charMat=new pc.ShaderMaterial({
  uniqueName:'showcase-char-decal',
  attributes:{aPosition:pc.SEMANTIC_POSITION,aUv0:pc.SEMANTIC_TEXCOORD0},
  vertexGLSL:charVertex,fragmentGLSL:charFragment,
 });
 charMat.blendType=pc.BLEND_NORMAL;
 charMat.depthWrite=false;
 charMat.cull=pc.CULLFACE_NONE;
 charMat.setParameter('uChar',0);
 charMat.setParameter('uGlow',0);
 const charPlane=new pc.Entity('Sofa scorch decal');
 charPlane.addComponent('render',{type:'plane',material:charMat});
 charPlane.setLocalScale(.62,1,.54);
 charPlane.enabled=false;
 root.addChild(charPlane);

 let charAccum=0,lastTime=0,activeFlag=false,displayVisible=false;
 return {
  reset(){charAccum=0;lastTime=0;light.light.intensity=0;charPlane.enabled=false;embers.forEach(e=>{e.entity.enabled=false;});},
  setVisible(visible){displayVisible=visible;root.enabled=activeFlag&&visible;},
  update({enabled,anchor,flame,smoke,simTime,apartment=false}){
   activeFlag=Boolean(enabled&&anchor);
   root.enabled=activeFlag&&(!apartment||displayVisible);
   if(!activeFlag)return;
   const dt=simTime>=lastTime?Math.min(.2,simTime-lastTime):0;
   if(simTime<lastTime)charAccum=0;
   lastTime=simTime;
   if(flame>.05)charAccum=Math.min(1,charAccum+dt*.085*flame);
   const flicker=.82+.12*Math.sin(simTime*13.7)+.08*Math.cos(simTime*23.1+.7)+.06*Math.sin(simTime*37.3);
   light.setPosition(anchor[0]+.04*Math.sin(simTime*9),anchor[1]+.36,anchor[2]+.04*Math.cos(simTime*11));
   light.light.intensity=flame*(apartment?.65:3.2)*flicker;
   if(apartment)light.light.range=1.7;
   charPlane.setPosition(anchor[0],anchor[1]+.012,anchor[2]+.02);
   charPlane.enabled=!apartment&&charAccum>.02;
   charMat.setParameter('uChar',charAccum);
   charMat.setParameter('uGlow',flame*flicker);
   const showEmbers=flame>.08;
   for(const e of embers){
    e.entity.enabled=showEmbers;
    if(!showEmbers)continue;
    const u=(simTime*e.speed+e.phase)%1;
    const r=e.radius*(.55+.85*u);
    const theta=e.angle+simTime*e.swirl;
    const x=anchor[0]+Math.cos(theta)*r;
    const y=anchor[1]+.06+u*1.28;
    const z=anchor[2]+Math.sin(theta)*r;
    const s=(.008+.012*(1-u))*Math.min(1,flame*1.5);
    e.entity.setPosition(x,y,z);
    e.entity.setLocalScale(s,s*1.5,s);
   }
  },
 };
}

export class CinematicDirector{
 constructor(){
  this.enabled=false;
  this.pos=[6.88,1.72,-3.28];
  this.target=[5.35,.68,-2.55];
  this.shot='establishing';
  this.initialized=false;
 }
 reset({isNav=false}={}){
  this.initialized=false;
  this.shot='establishing';
  if(isNav){
   this.pos=[6.82,2.15,-3.35];
   this.target=[5.65,.78,-2.55];
  }else{
   this.pos=[6.88,1.72,-3.28];
   this.target=[5.35,.68,-2.55];
  }
 }
 desiredPose({simTime,robot,heading,pendingType,done,fireAnchor,isNav,flame}){
  const fire=fireAnchor??[5.5,.59,-2.15];
  const [rx,rz]=robot;
  // Shot 5: Clearance pull-back
  if(done){
   this.shot='clearance';
   return {pos:[6.86,2.12,-3.48],target:[lerp(rx,fire[0],.55),.72,lerp(rz,fire[2],.55)]};
  }
  // Shot 4: Hero 45-degree two-shot during active suppression
  if(pendingType==='suppress'){
   this.shot='hero-suppress';
   const drift=Math.sin(simTime*.25)*.16;
   return {pos:[6.84,1.62,-3.18+drift],target:[lerp(rx,fire[0],.52),.68,lerp(rz,fire[2],.52)]};
  }
  // Shot 3: Dynamic over-the-shoulder chase during cross-room / approach walking
  if(pendingType==='moveTo'||pendingType==='nav-checkpoint'||pendingType==='nav-turn'){
   this.shot='chase';
   const inKitchen=rz<-5.3;
   if(inKitchen){
    // Safe interior kitchen-doorway vantage watching Go2 exit kitchen
    return {pos:[7.18,1.68,-4.55],target:[rx,.52,rz]};
   }
   const backX=rx-Math.cos(heading)*1.35+Math.sin(heading)*.42;
   const backZ=rz+Math.sin(heading)*1.35+Math.cos(heading)*.42;
   return {
    pos:[clamp(backX,4.65,7.35),1.48,clamp(backZ,-4.95,-1.55)],
    target:[lerp(rx,fire[0],.35),.62,lerp(rz,fire[2],.35)],
   };
  }
  // Shot 2: Ignition push-in when sofa fire lights up
  if(flame>.12&&simTime<9.5){
   this.shot='ignition';
   return {pos:[6.48,1.52,-3.08],target:[fire[0],fire[1]+.24,fire[2]]};
  }
  // Shot 1: Slow establishing dolly across living room (or kitchen+living room for NAV01)
  this.shot='establishing';
  const pan=Math.sin(simTime*.22)*.24;
  return isNav
   ? {pos:[6.84,2.08,-3.38+pan],target:[5.75,.72,-2.55]}
   : {pos:[6.86,1.76,-3.28+pan],target:[5.38,.68,-2.52]};
 }
 update(dt,state){
  const desired=this.desiredPose(state);
  if(!this.initialized){
   this.pos=[...desired.pos];
   this.target=[...desired.target];
   this.initialized=true;
   return this.pose();
  }
  const alpha=1-Math.exp(-Math.min(.1,Math.max(.001,dt))*2.8);
  for(let i=0;i<3;i++){
   this.pos[i]=lerp(this.pos[i],desired.pos[i],alpha);
   this.target[i]=lerp(this.target[i],desired.target[i],alpha);
  }
  return this.pose();
 }
 pose(){return {position:[...this.pos],target:[...this.target]};}
}
