import * as pc from 'playcanvas';
const vertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec3 vWorld;
void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;gl_Position=matrix_viewProjection*p;}`;
const fragment=`precision highp float;
#include "screenDepthPS"
varying vec3 vWorld;uniform vec3 view_position;uniform vec3 uLower;uniform vec3 uUpper;uniform vec3 uGrid;uniform vec3 uScales;
uniform sampler2D uA;uniform sampler2D uB;uniform sampler2D uRamp;uniform vec2 uResolution;uniform vec2 uColorRange;
uniform float uModern;uniform float uMix;uniform float uSmoke;uniform float uFlame;uniform float uDensity;uniform float uIntensity;uniform vec3 uSmokeColor;uniform float uShowcase;uniform float uSpectator;
vec4 sampleField(sampler2D tex,vec3 uv){
 vec3 p=clamp(uv*uGrid-.5,vec3(0.),uGrid-1.),b=floor(p),f=fract(p);vec4 value=vec4(0.);
 for(int z=0;z<2;z++)for(int y=0;y<2;y++)for(int x=0;x<2;x++){
  vec3 o=vec3(float(x),float(y),float(z)),q=min(b+o,uGrid-1.),w=mix(1.-f,f,o);
  vec4 v=texture2D(tex,vec2((q.x+.5)/uGrid.x,(q.z*uGrid.y+q.y+.5)/(uGrid.y*uGrid.z)));
  value+=vec4(v.rgb*v.rgb*uScales,v.a)*w.x*w.y*w.z;
 }return value;
}
void main(){
 vec3 rd=normalize(vWorld-view_position),safe=sign(rd+vec3(1e-10))*max(abs(rd),vec3(1e-6));
 vec3 a=(uLower-view_position)/safe,b=(uUpper-view_position)/safe,lo=min(a,b),hi=max(a,b);
 float start=max(0.,max(lo.x,max(lo.y,lo.z))),end=min(hi.x,min(hi.y,hi.z));
 float depth=getLinearScreenDepth(gl_FragCoord.xy/uResolution);
 end=min(end,depth/max(-(matrix_view*vec4(rd,0.)).z,1e-5)-.001);
 if(end<=start)discard;
 float ds=(end-start)/96.,T=1.;vec3 L=vec3(0.),S=vec3(0.);
 for(int i=0;i<96;i++){
  vec3 p=view_position+rd*(start+(float(i)+.5)*ds),uv=(p-uLower)/(uUpper-uLower);
  vec4 s=mix(sampleField(uA,uv),sampleField(uB,uv),uMix);
  float density=s.r*uSmoke*uDensity,flame=s.g*uFlame;
  vec3 color=texture2D(uRamp,vec2(clamp((s.b-uColorRange.x)/(uColorRange.y-uColorRange.x),0.,1.),.5)).rgb;
  if(uModern>.5&&uSpectator>.5){
   // The cache stores simulation density. Convert it to visible soot extinction per metre.
   density*=8.;
   float fuel=clamp(s.b/.32,0.,1.);
   flame*=smoothstep(.012,.085,s.g);
   float core=smoothstep(.14,.56,s.g)*fuel;
   vec3 tongue=mix(vec3(.84,.023,.003),color,smoothstep(.05,.38,s.g));
   tongue=mix(tongue,vec3(1.,.81,.54),core*core);
   L+=T*tongue*flame*uIntensity*.24*ds;
   float scatter=flame*smoothstep(.015,.25,s.b);
   S+=T*density*(vec3(.032,.035,.041)+scatter*vec3(.68,.14,.018))*ds;
   T*=exp(-(density+3.2*flame)*ds);if(T<.005)break;
   continue;
  }
  if(uShowcase>.5&&uSpectator>.5){
   float core=pow(clamp(flame*1.35,0.,1.),2.0);
   vec3 fireCol=mix(color,vec3(1.,.94,.72),core*.55);
   L+=T*fireCol*flame*uIntensity*1.32*ds;
   float fireGlow=uFlame*exp(-max(0.,uv.y-.10)*3.8)*density;
   vec3 soot=mix(vec3(.07,.08,.10),uSmokeColor,.35+.65*s.a);
   S+=T*(soot*density+vec3(1.05,.38,.07)*fireGlow*.55)*ds;
  }else{
   L+=T*color*flame*uIntensity*ds;
  }
  T*=exp(-(density+flame*mix(.4,100.,uShowcase))*ds);if(T<.005)break;
 }
 vec3 display=pow(vec3(1.)-exp(-L),vec3(1./2.2));
 if(uModern>.5&&uSpectator>.5){
  // Linear HDR radiance. CameraFrame applies ACES once after composition.
  gl_FragColor=vec4(S+L,1.-T);
 }else if(uShowcase>.5&&uSpectator>.5){
  // Hue-preserving exposure with warm fire-lit smoke scattering and self-shadowed soot.
  float peak=max(L.r,max(L.g,L.b));
  display=L/max(peak,1e-5)*(1.-exp(-peak*1.25))*(1.-T);
  vec3 smokeLit=S/(vec3(1.)+S*.45);
  gl_FragColor=vec4(smokeLit+display,1.-T);
 }else if(uShowcase>.5){
  float peak=max(L.r,max(L.g,L.b));
  display=L/max(peak,1e-5)*(1.-exp(-peak))*(1.-T);
  gl_FragColor=vec4(uSmokeColor*(1.-T)+display,1.-T);
 }else{
  gl_FragColor=vec4(uSmokeColor*(1.-T)+display,1.-T);
 }
}`;
// Compact uniform runs on large apartment frames. Expand only the two GPU-bound frames.
function packFrame(bytes){
 const v=new Uint32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4),out=new Uint32Array(v.length+Math.ceil(v.length/8)+8);
 let src=0,dst=0,raw=0;
 const flush=(end)=>{if(end>raw){out[dst++]=end-raw;out.set(v.subarray(raw,end),dst);dst+=end-raw;}};
 while(src<v.length){
  let end=src+1;while(end<v.length&&v[end]===v[src])end++;
  if(end-src>=6){flush(src);out[dst++]=(end-src)|0x80000000;out[dst++]=v[src];raw=end;}
  src=end;
 }
 flush(src);return out.slice(0,dst);
}
function unpackFrame(runs,bytes){
 const dst=new Uint32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
 for(let i=0,j=0;i<runs.length;){const key=runs[i++],n=key&0x7fffffff;
  if(key>>>31)dst.fill(runs[i++],j,j+n);else{dst.set(runs.subarray(i,i+n),j);i+=n;}j+=n;
 }
}
export async function createVolume(app,base,progress=()=>{}){
 const meta=await fetch(base+'/metadata.json').then(r=>r.json()),[w,h,d]=meta.dimensions;
 if(h*d>app.graphicsDevice.maxTextureSize)throw Error('volume atlas too large');
 const modern=meta.renderProfile==='nav02-fire-v1';
 const frames=[];
 for(const frame of meta.frames){
  const r=await fetch(base+'/'+frame.file);if(!r.ok)throw Error('missing '+frame.file);
  const b=await r.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(v=>v.toString(16).padStart(2,'0')).join('');
  if(hash!==frame.sha256||b.byteLength!==w*h*d*4)throw Error('volume checksum mismatch');
  frames.push(modern?packFrame(new Uint8Array(b)):new Uint8Array(b));progress(frames.length/meta.frames.length);
 }
 const textures=[0,1].map(i=>new pc.Texture(app.graphicsDevice,{name:'TV Pyro '+i,width:w,height:h*d,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE}));
 const ramp=new pc.Texture(app.graphicsDevice,{name:'TV Pyro color',width:256,height:1,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_LINEAR,magFilter:pc.FILTER_LINEAR});
 const data=ramp.lock();meta.pyroLook.colorRamp.forEach((c,i)=>{for(let j=0;j<3;j++)data[i*4+j]=Math.round(Math.min(1,c[j])*255);data[i*4+3]=255;});ramp.unlock();
 const mat=new pc.ShaderMaterial({uniqueName:'episode-tv-volume',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:vertex,fragmentGLSL:fragment});
 mat.blendType=pc.BLEND_PREMULTIPLIED;mat.cull=pc.CULLFACE_FRONT;mat.depthTest=false;mat.depthWrite=false;
 mat.setParameter('uModern',modern?1:0);mat.setParameter('uShowcase',modern||meta.renderProfile==='showcase-fire-v1'?1:0);
 mat.setParameter('uSpectator',0);
 // Showcase uses the native reference look with explicit display exposure to
 // preserve coloured flame detail. Frozen benchmark mapping stays unchanged.
 const exposure=meta.renderProfile==='showcase-fire-v1'?(meta.pyroLook.displayExposure??1):1;
 for(const [key,v] of Object.entries({uLower:meta.worldLower,uUpper:meta.worldUpper,uGrid:meta.dimensions,uScales:meta.fieldScales,uRamp:ramp,uColorRange:meta.pyroLook.colorRange,uDensity:meta.pyroLook.densityScale,uIntensity:meta.pyroLook.intensityScale*exposure}))mat.setParameter(key,v);
 const entity=new pc.Entity('TV cached Pyro');entity.addComponent('render',{type:'box',material:mat});entity.enabled=false;
 entity.setPosition(...meta.worldLower.map((v,i)=>(v+meta.worldUpper[i])/2));entity.setLocalScale(...meta.worldLower.map((v,i)=>meta.worldUpper[i]-v));app.root.addChild(entity);
 const indices=[-1,-1];
 return {entity,meta,setSpectatorPass(on){mat.setParameter('uSpectator',on?1:0);},place(offset=[0,0,0],scale=[1,1,1],anchor=[0,0,0]){
   const transform=bound=>bound.map((v,i)=>anchor[i]+(v-anchor[i])*scale[i]+offset[i]);
   const lower=transform(meta.worldLower),upper=transform(meta.worldUpper);
   mat.setParameter('uLower',lower);mat.setParameter('uUpper',upper);
   entity.setPosition(...lower.map((v,i)=>(v+upper[i])/2));
   entity.setLocalScale(...lower.map((v,i)=>upper[i]-v));
 },update(fields){
   const pos=Math.min(frames.length-1,fields.sourceTime*meta.fps),a=Math.floor(pos),b=Math.min(a+1,frames.length-1);
   [a,b].forEach((idx,i)=>{if(indices[i]!==idx){const bytes=textures[i].lock();if(modern)unpackFrame(frames[idx],bytes);else bytes.set(frames[idx]);textures[i].unlock();indices[i]=idx;}});
   mat.setParameter('uA',textures[0]);mat.setParameter('uB',textures[1]);mat.setParameter('uMix',pos-a);
   mat.setParameter('uSmoke',fields.smoke);mat.setParameter('uFlame',fields.flame);mat.setParameter('uSmokeColor',fields.smokeColor??[.18,.19,.20]);mat.setParameter('uResolution',[app.graphicsDevice.width,app.graphicsDevice.height]);
   entity.enabled=fields.smoke>1e-4||fields.flame>1e-4;
 }};
}
