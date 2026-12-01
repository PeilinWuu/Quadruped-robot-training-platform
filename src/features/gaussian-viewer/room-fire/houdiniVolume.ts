import * as pc from 'playcanvas'
import { GS_DEPTH_GLSL } from '../depth/gsDepthShader'

export const vertex = `attribute vec3 aPosition; uniform mat4 matrix_model; uniform mat4 matrix_viewProjection;
varying vec3 vWorldPosition; void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorldPosition=p.xyz;gl_Position=matrix_viewProjection*p;}`
export const fragment = `precision highp float;
${GS_DEPTH_GLSL}
varying vec3 vWorldPosition;
uniform vec3 view_position;
uniform vec3 uLower;
uniform vec3 uUpper;
uniform vec3 uGrid;
uniform vec3 uScales;
uniform sampler2D uA;
uniform sampler2D uB;
uniform sampler2D uDepth;
uniform vec2 uViewport;
uniform mat4 matrix_view;
uniform float uAlpha;
uniform float uFarClip;
uniform float uDepthOn;
uniform float uEmission;
uniform float uSmoke;
uniform float uShadow;
uniform float uSteps;
uniform float uFlameCutoff;
uniform float uFireExtinction;
uniform float uHeatColorScale;
uniform float uDisplayRevised;
uniform float uLinearComposite;
uniform float uMaterialFire;
uniform float uBakedLook;
uniform float uBakedIntensity;
uniform float uLookdev;
uniform float uRadianceProfile;
uniform highp sampler2D uLightA;
uniform highp sampler2D uLightB;
uniform vec3 uLightGrid;
uniform float uLightGain;
uniform float uLabelPass;
uniform vec2 uBakedColorRange;
uniform sampler2D uBakedColor;
uniform sampler2D uSceneColor;
uniform vec3 uFireOrigin;
vec4 frame(sampler2D t,vec3 uv){
 vec3 p=clamp(uv*uGrid-.5,vec3(0.),uGrid-1.);float z=floor(p.z),z1=min(z+1.,uGrid.z-1.);
 if(uRadianceProfile>.5){
  // Decode BEFORE trilinear filtering: sqrt-encoded interpolation loses peaks.
  vec3 base=floor(p),f=fract(p);vec4 value=vec4(0.);
  for(int iz=0;iz<2;iz++)for(int iy=0;iy<2;iy++)for(int ix=0;ix<2;ix++){
   vec3 o=vec3(float(ix),float(iy),float(iz)),q=min(base+o,uGrid-1.);
   vec3 w=mix(1.-f,f,o);
   vec4 v=texture2D(t,vec2((q.x+.5)/uGrid.x,(q.z*uGrid.y+q.y+.5)/(uGrid.y*uGrid.z)));
   value+=vec4(v.rgb*v.rgb*uScales,v.a)*w.x*w.y*w.z;
  }
  return value;
 }
 vec2 a=vec2((p.x+.5)/uGrid.x,(z*uGrid.y+p.y+.5)/(uGrid.y*uGrid.z));
 vec2 b=vec2(a.x,(z1*uGrid.y+p.y+.5)/(uGrid.y*uGrid.z));
 vec4 s=mix(texture2D(t,a),texture2D(t,b),fract(p.z));
 return vec4(s.rgb*s.rgb*uScales,s.a);
}
vec3 incident(sampler2D t,vec3 uv){
 // Half-float LINEAR radiance can use hardware bilinear filtering directly.
 vec3 p=clamp(uv*uLightGrid-.5,vec3(0.),uLightGrid-1.);
 float z=floor(p.z),z1=min(z+1.,uLightGrid.z-1.);
 vec2 a=vec2((p.x+.5)/uLightGrid.x,(z*uLightGrid.y+p.y+.5)/(uLightGrid.y*uLightGrid.z));
 vec2 b=vec2(a.x,(z1*uLightGrid.y+p.y+.5)/(uLightGrid.y*uLightGrid.z));
 return mix(texture2D(t,a).rgb,texture2D(t,b).rgb,fract(p.z));
}
vec3 tonemap(vec3 x){x=max(x,vec3(0.));return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.);}
vec3 srgb(vec3 x){return mix(x*12.92,1.055*pow(max(x,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),x));}
vec3 linearColor(vec3 x){return mix(x/12.92,pow((x+.055)/1.055,vec3(2.4)),step(vec3(.04045),x));}
// Invert this preview's display curve for the already displayed GS background.
// This preserves the background at zero volume, but does not recover camera HDR.
vec3 inverseTonemap(vec3 y){vec3 a=2.51-2.43*y,b=.03-.59*y;return (-b+sqrt(b*b+4.*a*.14*y))/(2.*a);}
void main(){
 vec3 rd=normalize(vWorldPosition-view_position);
 vec3 safe=sign(rd+vec3(1e-10))*max(abs(rd),vec3(1e-6));
 vec3 a=(uLower-view_position)/safe,b=(uUpper-view_position)/safe,lo=min(a,b),hi=max(a,b);
 float begin=max(0.,max(lo.x,max(lo.y,lo.z))),end=min(hi.x,min(hi.y,hi.z));
 if(uDepthOn>.5){float d=gsDepthMeters(texture2D(uDepth,gl_FragCoord.xy/uViewport),uFarClip);
  end=min(end,d/max(-(matrix_view*vec4(rd,0.)).z,1e-5)-.008);}
 if(end<=begin)discard;
 float ds=(end-begin)/uSteps,T=1.;vec3 L=vec3(0.),Le=vec3(0.),Ls=vec3(0.);
 for(int i=0;i<512;i++){
  if(float(i)>=uSteps)break;
  vec3 p=view_position+rd*(begin+(float(i)+.5)*ds),uv=(p-uLower)/(uUpper-uLower);
  vec4 s=mix(frame(uA,uv),frame(uB,uv),uAlpha);
  float smoke=s.r*uSmoke,flame=max(s.g-uFlameCutoff,0.)/(1.-uFlameCutoff);
  if(uLinearComposite>.5)flame=smoothstep(.08,.24,s.g)*(1.-smoothstep(.85,1.8,s.g));
  if(uMaterialFire>.5)flame=pow(smoothstep(.045,.72,max(s.g,0.)),1.35);
  if(uBakedLook>.5)flame=max(s.g,0.);
  if(smoke<.0002&&flame<.0002)continue;
  float hot=clamp(s.b/uHeatColorScale,0.,1.);
  vec3 fire=mix(vec3(1.,.003,.0001),vec3(1.,.09,.001),smoothstep(.18,.7,hot));
  fire=mix(fire,vec3(1.,.7,.16),smoothstep(.65,1.,hot));
  float emission=pow(max(flame,0.),1.5)*uEmission*(.3+hot*hot*1.7);
  if(uLinearComposite>.5){
   // Resolved flame drives emission; temperature only changes color/brightness.
   fire=mix(vec3(1.,.12,.004),vec3(1.,.42,.045),smoothstep(.12,.75,hot));
   fire=mix(fire,vec3(1.,.68,.22),smoothstep(.65,1.,hot));
   emission=flame*uEmission*(.2+.8*hot*hot);
  }
  if(uMaterialFire>.5){
   // The official network has already masked fresh reactants out of flame.
   // Third channel is fuel_mask (reaction age), explicitly not temperature.
   float age=clamp(s.b/.5,0.,1.);
   fire=mix(vec3(1.,.025,.0005),vec3(1.,.22,.018),smoothstep(.08,.7,age));
   emission=flame*uEmission;
  }
  if(uBakedLook>.5){
   // Preserve Pyro Bake's field bindings and linear intensity response.
   // fuel_mask controls color; it is not temperature or additional opacity.
   float colorU=clamp((s.b-uBakedColorRange.x)/(uBakedColorRange.y-uBakedColorRange.x),0.,1.);
   fire=texture2D(uBakedColor,vec2((colorU*255.+.5)/256.,.5)).rgb;
   emission=flame*uBakedIntensity*uEmission;
  }
  if(uLookdev>.5&&uRadianceProfile<.5){
   // Artistic emission grade, not a temperature/blackbody reconstruction.
   // Use the existing flame signal to separate dim edges and luminous cores.
   float core=smoothstep(.10,.65,flame);
   fire=mix(vec3(1.,.075,.006),vec3(1.,.30,.055),core);
   fire=mix(fire,vec3(1.,.62,.22),smoothstep(.65,.85,flame)*.35);
   emission*=smoothstep(.004,.06,flame)*(.6+.4*core);
  }
  float extinction=smoke+flame*uFireExtinction;
  float alpha=1.-exp(-extinction*ds);
  float sky=mix(1.,s.a,uShadow);
  // Baked vertical smoke shadow plus a local artistic fire-scattering term.
  float distanceToFire=length((p-uFireOrigin)*vec3(1.,.7,1.));
  vec3 scatter=vec3(.095,.105,.12)*(.12+.88*sky)+vec3(.7,.16,.025)*.04/(.15+distanceToFire*distanceToFire);
  L+=T*(fire*emission*ds+scatter*alpha);
  Le+=T*fire*emission*(uLinearComposite>.5?(extinction>1e-5?alpha/extinction:ds):ds);
  vec3 smokeLight=vec3(.095,.105,.12)*(.12+.88*sky);
  if(uLookdev>.5){
   // Local, view-independent single-scatter approximation, masked by smoke.
   // Coupled to current emission so extinguished volumes cannot light themselves.
   float localGlow=emission/(1.+emission);
   // Exported sky transmittance uses extinction scale 5.
   smokeLight=vec3(.055,.063,.075)*(.12+.88*pow(sky,uSmoke/5.));
   smokeLight+=vec3(1.,.24,.035)*localGlow*.7;
  }
  if(uRadianceProfile>.5){
   smokeLight=vec3(.055,.063,.075)*(.12+.88*pow(sky,uSmoke/5.));
   smokeLight+=mix(incident(uLightA,uv),incident(uLightB,uv),uAlpha)*uLightGain*uEmission;
  }
  Ls+=T*smokeLight*alpha;
  T*=1.-alpha;if(T<.008)break;
 }
 float opacity=1.-T;
 if(uLabelPass>.5){
  // Camera-visible emission after identical depth clipping and smoke attenuation.
  // Grayscale radiance contribution, NOT a color-key of the RGB scene.
  vec3 labelEmission=Le;
  if(uLookdev>.5&&uRadianceProfile<.5)labelEmission/=1.+dot(labelEmission,vec3(.2126,.7152,.0722))/1.5;
  float signal=clamp(dot(labelEmission,vec3(.2126,.7152,.0722)),0.,1.);
  gl_FragColor=vec4(vec3(signal),1.);return;
 }
 if(uLinearComposite>.5){
  vec3 background=texture2D(uSceneColor,gl_FragCoord.xy/uViewport).rgb;
  // Soft luminance shoulder on the emission pass before the common display
  // transform. Preserve RGB ratios rather than clipping individual channels.
  // This is an artistic highlight grade, not an ACES output transform.
  if(uLookdev>.5&&uRadianceProfile<.5)Le/=1.+dot(Le,vec3(.2126,.7152,.0722))/1.5;
  vec3 radiance=inverseTonemap(linearColor(background))*T+Le+Ls;
  gl_FragColor=vec4(srgb(tonemap(radiance)),1.);return;
 }
 if(uDisplayRevised>.5){
  // Keep transparent emission additive. Dividing emission by a tiny invented
  // coverage previously desaturated even weak flames into a white mist.
  vec3 smokeColor=srgb(tonemap(Ls/max(opacity,.0001)))*opacity;
  // Additive radiance needs a lower display exposure than the former
  // opacity-normalized treatment; preserve saturated orange in weak flames.
  gl_FragColor=vec4(smokeColor+srgb(tonemap(Le*.25)),opacity);return;
 }
 // Include emitting, nearly transparent flame in display-space premultiplied blending.
 float cover=max(opacity,clamp(max(L.r,max(L.g,L.b))*.22,0.,.97));
 if(cover<.001)discard;
 gl_FragColor=vec4(srgb(tonemap(L/max(cover,.001)))*cover,cover);
}`

export async function createHoudiniVolume(app: pc.Application, layer: pc.Layer, base='/houdini-assets/table-fire-v2/', options: {signal?:AbortSignal;onProgress?:(n:number)=>void;incidentBase?:string}={}) {
  const response=await fetch(base+'metadata.json',{signal:options.signal})
  if(!response.ok)throw Error('Houdini volume metadata unavailable')
  const metadataBytes=await response.arrayBuffer()
  const meta=JSON.parse(new TextDecoder().decode(metadataBytes))
  if(meta.schema!=='houdini-pyro-browser-v1'||meta.dimensions.length!==3||meta.dimensions.some((x:number)=>!Number.isInteger(x)||x<2)||!Number.isFinite(meta.fps)||meta.fps<=0||!meta.frames.length)throw Error('Invalid Houdini volume metadata')
  const [w,h,d]=meta.dimensions
  const look=meta.pyroLook
  if(look?.displayExposure!==undefined&&(!Number.isFinite(look.displayExposure)||look.displayExposure<0))throw Error('Invalid Pyro display exposure')
  if(look&&(look.schema!=='pyro-look-v1'||meta.channels[1]!==look.intensityField||meta.channels[2]!==look.colorField||!Number.isFinite(look.intensityScale)||look.intensityScale<0||!Number.isFinite(look.densityScale)||look.densityScale<0||look.colorRange?.length!==2||!look.colorRange.every(Number.isFinite)||look.colorRange[1]<=look.colorRange[0]||look.colorRamp?.length!==256||look.colorRamp.some((v:number[])=>v.length!==3||v.some(x=>!Number.isFinite(x)||x<0||x>1))))throw Error('Unsupported Pyro look profile')
  if(w>app.graphicsDevice.maxTextureSize||h*d>app.graphicsDevice.maxTextureSize)throw Error('Houdini atlas exceeds GPU texture limit')
  const frames:Uint8Array[]=[]
  for(const f of meta.frames){
    if(!/^frame_\d+\.bin$/.test(f.file))throw Error('Invalid frame path')
    const r=await fetch(base+f.file,{signal:options.signal});if(!r.ok)throw Error('Houdini frame unavailable')
    const bytes=await r.arrayBuffer()
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
    if(bytes.byteLength!==w*h*d*4||hash!==f.sha256)throw Error('Houdini frame integrity failed')
    frames.push(new Uint8Array(bytes));options.onProgress?.(frames.length/meta.frames.length)
  }
  const lightFrames:Uint16Array[]=[]
  let lightMeta:any=null
  if(options.incidentBase){
    const r=await fetch(options.incidentBase+'metadata.json',{signal:options.signal})
    if(!r.ok)throw Error('Incident radiance metadata unavailable')
    lightMeta=await r.json()
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',metadataBytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
    if(lightMeta.schema!=='fire-incident-radiance-v1'||lightMeta.sourceMetadataSha256!==hash||lightMeta.fps!==meta.fps||lightMeta.frames?.length!==frames.length||lightMeta.dimensions?.length!==3||lightMeta.dimensions.some((x:number)=>!Number.isInteger(x)||x<2)||JSON.stringify(lightMeta.worldLower)!==JSON.stringify(meta.worldLower)||JSON.stringify(lightMeta.worldUpper)!==JSON.stringify(meta.worldUpper)||!(lightMeta.emissionScale>0)||!(lightMeta.albedo>=0&&lightMeta.albedo<=1))throw Error('Incident radiance does not match volume')
    const [lw,lh,ld]=lightMeta.dimensions
    if(lw>app.graphicsDevice.maxTextureSize||lh*ld>app.graphicsDevice.maxTextureSize)throw Error('Light atlas exceeds GPU texture limit')
    for(let i=0;i<lightMeta.frames.length;i++){
      const f=lightMeta.frames[i]
      if(!/^light_\d+\.bin$/.test(f.file)||f.sourceSha256!==meta.frames[i].sha256)throw Error('Invalid incident radiance frame')
      const r=await fetch(options.incidentBase+f.file,{signal:options.signal})
      if(!r.ok)throw Error('Incident radiance frame unavailable')
      const bytes=await r.arrayBuffer()
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
      if(bytes.byteLength!==lw*lh*ld*8||hash!==f.sha256)throw Error('Incident radiance integrity failed')
      lightFrames.push(new Uint16Array(bytes))
    }
  }
  const lightTextures=lightMeta?[0,1].map(i=>new pc.Texture(app.graphicsDevice,{name:'Incident fire radiance '+i,width:lightMeta.dimensions[0],height:lightMeta.dimensions[1]*lightMeta.dimensions[2],format:pc.PIXELFORMAT_RGBA16F,mipmaps:false,minFilter:pc.FILTER_LINEAR,magFilter:pc.FILTER_LINEAR,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE})):[]
  const textures=[0,1].map(i=>new pc.Texture(app.graphicsDevice,{name:'Houdini frame '+i,width:w,height:h*d,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_LINEAR,magFilter:pc.FILTER_LINEAR,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE}))
  const material=new pc.ShaderMaterial({uniqueName:'Houdini-field-volume-v1',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:vertex,fragmentGLSL:fragment})
  material.blendType=pc.BLEND_PREMULTIPLIED;material.cull=pc.CULLFACE_FRONT;material.depthTest=false;material.depthWrite=false
  const entity=new pc.Entity('Houdini fire and smoke')
  entity.addComponent('render',{type:'box',material,layers:[layer.id]})
  const lo=meta.worldLower,hi=meta.worldUpper
  entity.setPosition(...lo.map((v:number,i:number)=>(v+hi[i])*.5) as [number,number,number])
  entity.setLocalScale(...lo.map((v:number,i:number)=>hi[i]-v) as [number,number,number])
  for(const mi of entity.render!.meshInstances)mi.drawOrder=2000
  app.root.addChild(entity)
  for(const [k,v] of Object.entries({uLower:lo,uUpper:hi,uGrid:meta.dimensions,uScales:meta.fieldScales,uA:textures[0],uB:textures[1],uEmission:180,uSmoke:16,uShadow:1,uSteps:160,uDepthOn:0,uFlameCutoff:meta.solidPlayback?.sceneSimulation?.length ? .003 : .22,uFireOrigin:[2.95,1.05,3.4]}))material.setParameter(k,v as any)
  const indices=[-1,-1]
  const linear=meta.renderProfile==='linear-fire-v3'||meta.renderProfile==='material-fire-v1'
  material.setParameter('uLookdev',0)
  material.setParameter('uRadianceProfile',0)
  material.setParameter('uLightA',lightTextures[0]??textures[0])
  material.setParameter('uLightB',lightTextures[1]??textures[1])
  material.setParameter('uLightGrid',lightMeta?.dimensions??[1,1,1])
  material.setParameter('uLightGain',lightMeta?lightMeta.albedo/lightMeta.emissionScale:0)
  material.setParameter('uLabelPass',0)
  material.setParameter('uMaterialFire',meta.renderProfile==='material-fire-v1'?1:0)
  const bakedColor=new pc.Texture(app.graphicsDevice,{name:'Pyro Bake color ramp',width:256,height:1,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_LINEAR,magFilter:pc.FILTER_LINEAR,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE})
  const ramp=bakedColor.lock() as Uint8Array
  for(let i=0;i<256;i++){for(let c=0;c<3;c++)ramp[i*4+c]=Math.round((look?.colorRamp[i][c]??1)*255);ramp[i*4+3]=255}
  bakedColor.unlock()
  material.setParameter('uBakedLook',look?1:0)
  material.setParameter('uBakedIntensity',look?.intensityScale??1)
  material.setParameter('uBakedColorRange',look?.colorRange??[0,1])
  material.setParameter('uBakedColor',bakedColor)
  material.setParameter('uLinearComposite',linear?1:0)
  let sceneTexture:pc.Texture|null=null,sceneTarget:pc.RenderTarget|null=null
  const capture=(_camera:unknown,current:pc.Layer,transparent:boolean)=>{
    if(!linear||current!==layer||!transparent||!entity.enabled)return
    const device=app.graphicsDevice
    if(!sceneTexture||sceneTexture.width!==device.width||sceneTexture.height!==device.height){
      sceneTarget?.destroy();sceneTexture?.destroy()
      sceneTexture=new pc.Texture(device,{name:'GS display background before fire',width:device.width,height:device.height,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST})
      sceneTarget=new pc.RenderTarget({colorBuffer:sceneTexture,depth:false})
      material.setParameter('uSceneColor',sceneTexture)
    }
    if(!(device as pc.WebglGraphicsDevice).copyRenderTarget(device.renderTarget ?? undefined,sceneTarget ?? undefined,true,false))throw Error('GS background capture failed')
  }
  if(linear)app.scene.on('prerender:layer',capture)
  else material.setParameter('uSceneColor',textures[0])
  if(meta.gsNative){material.setParameter('uFlameCutoff',.003);}
  material.setParameter('uDisplayRevised',(meta.gsNative||['spread-front','material-flammable','material-balanced'].includes(meta.solidPlayback?.sceneSimulation))&&new URLSearchParams(location.search).get('render')!=='legacy'?1:0)
  const balanced=meta.gsNative||meta.solidPlayback?.sceneSimulation==='material-balanced'
  material.setParameter('uFireExtinction',balanced?4:meta.solidPlayback?.sceneSimulation ? 12 : 55)
  material.setParameter('uHeatColorScale',balanced ? .48 : meta.solidPlayback?.sceneSimulation ? .65 : 1.3)
  if(linear){material.setParameter('uHeatColorScale',1.4);material.setParameter('uFireExtinction',.6);material.setParameter('uSteps',224)}
  if(meta.renderProfile==='material-fire-v1'){material.setParameter('uFireExtinction',.15);material.setParameter('uSteps',320)}
  if(look){material.setParameter('uFireExtinction',0);material.setParameter('uEmission',1);material.setParameter('uSmoke',look.densityScale)}
  function seek(t:number){const f=Math.max(0,Math.min(1,t))*(frames.length-1),j=Math.floor(f),k=Math.min(j+1,frames.length-1)
    ;[j,k].forEach((idx,i)=>{if(indices[i]!==idx){(textures[i].lock() as Uint8Array).set(frames[idx]);textures[i].unlock();if(lightTextures[i]){(lightTextures[i].lock() as Uint16Array).set(lightFrames[idx]);lightTextures[i].unlock()}indices[i]=idx}})
    material.setParameter('uAlpha',f-j)
  }
  function dispose(){app.scene.off('prerender:layer',capture);sceneTarget?.destroy();sceneTexture?.destroy();entity.destroy();material.destroy();bakedColor.destroy();textures.forEach(t=>t.destroy());lightTextures.forEach(t=>t.destroy());frames.length=0;lightFrames.length=0}
  seek(.5)
  return {entity,material,meta,lightMeta,seek,dispose,decodedBytes:[...frames,...lightFrames].reduce((n,f)=>n+f.byteLength,0)}
}
