import * as pc from 'playcanvas';
import {validateSprayMetadata,sprayEnvelope} from './showcase-volume-contract.mjs';
const vertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec3 vWorld;
void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;gl_Position=matrix_viewProjection*p;}`;
const fragment=`precision highp float;
#include "screenDepthPS"
varying vec3 vWorld;uniform vec3 view_position;uniform mat4 uInverse;
uniform sampler2D uA;uniform sampler2D uB;uniform vec3 uGrid;uniform vec2 uResolution;
uniform float uMix;uniform float uOpacity;uniform float uDensityScale;
float sampleDensity(sampler2D tex,vec3 uv){
 vec3 p=clamp(uv*uGrid-.5,vec3(0.),uGrid-1.),b=floor(p),f=fract(p);float value=0.;
 for(int z=0;z<2;z++)for(int y=0;y<2;y++)for(int x=0;x<2;x++){
  vec3 o=vec3(float(x),float(y),float(z)),q=min(b+o,uGrid-1.),w=mix(1.-f,f,o);
  float s=texture2D(tex,vec2((q.x+.5)/uGrid.x,(q.z*uGrid.y+q.y+.5)/(uGrid.y*uGrid.z))).r;
  value+=s*s*uDensityScale*w.x*w.y*w.z;
 }return value;
}
void main(){
 vec3 rd=normalize(vWorld-view_position),ro=(uInverse*vec4(view_position,1.)).xyz;
 vec3 localDir=(uInverse*vec4(rd,0.)).xyz;
 vec3 safe=sign(localDir+vec3(1e-10))*max(abs(localDir),vec3(1e-6));
 vec3 a=(-.5-ro)/safe,b=(.5-ro)/safe,lo=min(a,b),hi=max(a,b);
 float start=max(0.,max(lo.x,max(lo.y,lo.z))),end=min(hi.x,min(hi.y,hi.z));
 float depth=getLinearScreenDepth(gl_FragCoord.xy/uResolution);
 end=min(end,depth/max(-(matrix_view*vec4(rd,0.)).z,1e-5)-.002);
 if(end<=start)discard;
 float ds=(end-start)/64.,T=1.;vec3 L=vec3(0.);
 for(int i=0;i<64;i++){
  vec3 uv=ro+localDir*(start+(float(i)+.5)*ds)+.5;
  float density=mix(sampleDensity(uA,uv),sampleDensity(uB,uv),uMix);
  vec3 edge=smoothstep(vec3(0.),vec3(.07),uv)*(1.-smoothstep(vec3(.93),vec3(1.),uv));
  float absorb=1.-exp(-density*38.*uOpacity*edge.x*edge.y*edge.z*ds);
  vec3 tint=mix(vec3(.74,.87,.96),vec3(.96,.99,1.),.35+.65*T);
  L+=T*absorb*tint;T*=1.-absorb;
  if(T<.01)break;
 }
 gl_FragColor=vec4(L,1.-T);
}`;
export async function createSprayVolume(app,base){
 const response=await fetch(base+'/metadata.json');if(!response.ok)throw Error('spray cache missing: bake_demo_spray.py');
 const meta=await response.json(),byteLength=validateSprayMetadata(meta),[w,h,d]=meta.dimensions;
 if(h*d>app.graphicsDevice.maxTextureSize)throw Error('spray atlas exceeds texture limit');
 const frames=[];
 for(const row of meta.frames){
  const r=await fetch(base+'/'+row.file);if(!r.ok)throw Error('missing spray frame');
  const bytes=await r.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  if(bytes.byteLength!==byteLength||hash!==row.sha256)throw Error('spray checksum mismatch');frames.push(new Uint8Array(bytes));
 }
 const textures=[0,1].map(i=>new pc.Texture(app.graphicsDevice,{name:'Cached agent '+i,width:w,height:h*d,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE}));
 const material=new pc.ShaderMaterial({uniqueName:'showcase-agent-volume',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:vertex,fragmentGLSL:fragment});
 material.blendType=pc.BLEND_PREMULTIPLIED;material.cull=pc.CULLFACE_FRONT;material.depthWrite=false;material.depthTest=false;
 material.setParameter('uGrid',meta.dimensions);material.setParameter('uDensityScale',meta.fieldScales[0]*1.85);
 const entity=new pc.Entity('Prebaked extinguishing agent');entity.addComponent('render',{type:'box',material});app.root.addChild(entity);entity.enabled=false;
 const indices=[-1,-1],inverse=new pc.Mat4();let lastActiveTime=null,opacity=0,visible=true;
 return {entity,meta,setVisible(value){visible=value;entity.enabled=visible&&opacity>0;},reset(){lastActiveTime=null;opacity=0;entity.enabled=false;},
  update({active,origin,targetPosition,simTime}){
   if(active)lastActiveTime=simTime;
   opacity=sprayEnvelope({active,simTime,lastActiveTime});entity.enabled=visible&&opacity>0;
   if(!entity.enabled)return;
   const start=new pc.Vec3(...origin),target=new pc.Vec3(...targetPosition),direction=target.clone().sub(start),length=direction.length();
   if(length<.05){entity.enabled=false;return;}direction.mulScalar(1/length);
   const zScale=length/meta.nominalLength,lower=meta.worldLower,upper=meta.worldUpper;
   entity.setPosition(start.clone().add(direction.clone().mulScalar((lower[2]+upper[2])*.5*zScale)));
   entity.lookAt(target);entity.rotateLocal(0,180,0);
   entity.setLocalScale(upper[0]-lower[0],upper[1]-lower[1],(upper[2]-lower[2])*zScale);
   inverse.copy(entity.getWorldTransform()).invert();material.setParameter('uInverse',inverse.data);
   const pos=(simTime*meta.fps)%frames.length,a=Math.floor(pos),b=(a+1)%frames.length;
   [a,b].forEach((index,i)=>{if(indices[i]!==index){textures[i].lock().set(frames[index]);textures[i].unlock();indices[i]=index;}});
   for(const [name,value] of Object.entries({uA:textures[0],uB:textures[1],uMix:pos-a,uOpacity:opacity,uResolution:[app.graphicsDevice.width,app.graphicsDevice.height]}))material.setParameter(name,value);
  }};
}
