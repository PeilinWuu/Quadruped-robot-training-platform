import * as pc from 'playcanvas';
import {apartmentPass,surfacePlayback} from './nav02-state.mjs';

function indoorReflections(device){
 const width=64,height=32,sky=new pc.Texture(device,{width,height,format:pc.PIXELFORMAT_RGBA16F,
  projection:pc.TEXTUREPROJECTION_EQUIRECT,mipmaps:false});
 const pixels=sky.lock();
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const window=x>18&&x<29&&y>12&&y<22,ceiling=y>21;
  const color=window?[3.8,3.6,3.2]:ceiling?[.46,.42,.36]:[.22,.19,.16];
  for(let i=0;i<4;i++)pixels[(y*width+x)*4+i]=pc.FloatPacking.float2Half(color[i]??1);
 }
 sky.unlock();
 const source=pc.EnvLighting.generateLightingSource(sky,{size:64});
 const atlas=pc.EnvLighting.generateAtlas(source,{numReflectionSamples:32,numAmbientSamples:64});
 source.destroy();sky.destroy();return atlas;
}

export async function createApartmentPresentation(app,meshes,camera){
 const base='/nav02-assets/surface/';
 const meta=await fetch(base+'metadata.json').then(r=>r.json());
 const bytes=new Uint8Array(await fetch(base+'char-ember.bin').then(r=>r.arrayBuffer()));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 if(digest!==meta.sha256||bytes.length!==meta.frames*meta.faces*2)throw Error('NAV02 surface cache mismatch');
 const device=app.graphicsDevice,width=512,height=Math.ceil(meta.faces/width);
 const tex=new pc.Texture(device,{width,height,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST});
 const mat=new pc.ShaderMaterial({uniqueName:'nav02-face-char',attributes:{p:pc.SEMANTIC_POSITION,uv:pc.SEMANTIC_TEXCOORD0},
 vertexGLSL:'attribute vec3 p;attribute vec2 uv;uniform mat4 matrix_viewProjection;varying vec2 v;void main(){v=uv;gl_Position=matrix_viewProjection*vec4(p,1.);gl_Position.z-=.000015*gl_Position.w;}',
 fragmentGLSL:'precision highp float;varying vec2 v;uniform sampler2D state;uniform float glow;void main(){vec2 s=texture2D(state,v).rg;if(s.r<.004)discard;gl_FragColor=vec4(vec3(.024,.019,.017)+vec3(.61,.064,.012)*s.g*glow,.92*s.r);}'});
 mat.cull=pc.CULLFACE_NONE;mat.blendType=pc.BLEND_NORMAL;mat.depthWrite=false;mat.setParameter('state',tex);
 const root=new pc.Entity('NAV02 surface state');app.root.addChild(root);root.enabled=false;
 const instances=[];
 for(const slot of meta.slots){
  const sourceMesh=meshes[slot.mesh].resource.meshes[0],vertices=[],indices=[];
  sourceMesh.getPositions(vertices);sourceMesh.getIndices(indices);
  if(indices.length!==slot.faceCount*3)throw Error('NAV02 primitive order mismatch');
  const pos=new Float32Array(indices.length*3),uv=new Float32Array(indices.length*2);
  for(let k=0;k<indices.length;k++){
   const j=indices[k]*3,index=slot.faceOffset+Math.floor(k/3);
   pos[k*3]=vertices[j];pos[k*3+1]=vertices[j+1];pos[k*3+2]=vertices[j+2];
   uv[k*2]=(index%width+.5)/width;uv[k*2+1]=(Math.floor(index/width)+.5)/height;
  }
  const overlay=new pc.Mesh(device);overlay.setPositions(pos);overlay.setUvs(0,uv);overlay.update();
  const instance=new pc.MeshInstance(overlay,mat,root);instance.castShadow=false;instances.push(instance);
 }
 root.addComponent('render',{meshInstances:instances,castShadows:false});
 const atlas=indoorReflections(device),ambient=app.scene.ambientLight.clone(),previousAtlas=app.scene.envAtlas;
 const lights=app.root.findComponents('light').filter(l=>l.entity.name==='Room fill');
 const intensities=lights.map(l=>l.intensity),before=lights[0].castShadows,exposure=app.scene.exposure;
 const frame=new pc.CameraFrame(app,camera.camera);frame.rendering.sceneDepthMap=true;
 frame.rendering.toneMapping=pc.TONEMAP_ACES;frame.bloom.intensity=.035;frame.bloom.blurLevel=4;frame.update();
 // The spectator half-resolution pass feeds only bloom (depth of field disabled).
 frame.renderPassCamera.scenePassHalf.shader=pc.ShaderUtils.createShader(device,{
  uniqueName:'Nav02BloomBrightPass',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexChunk:'quadVS',
  fragmentGLSL:`precision highp float; uniform sampler2D sourceTexture; varying vec2 uv0;
   void main(){vec3 c=texture2D(sourceTexture,uv0).rgb;float y=dot(c,vec3(.2126,.7152,.0722));
   gl_FragColor=vec4(c*max(0.,y-1.45)/max(y,.0001),1.);}`
 });
 let previous=null,lastFrame=-1;
 return {reset(){lastFrame=-1;},setVisible(kind,pass){
   const on=apartmentPass(kind,pass);if(on===previous)return;previous=on;
   root.enabled=on;app.scene.ambientLight=on?new pc.Color(.10,.10,.10):ambient;
   app.scene.envAtlas=on?atlas:previousAtlas;app.scene.exposure=on?.90:exposure;
   lights.forEach((light,i)=>{light.intensity=on?(i===0?.82:.08):intensities[i];});
   lights[0].castShadows=on||before;
   if(on){lights[0].shadowType=pc.SHADOW_PCF3_32F;lights[0].shadowDistance=14;lights[0].shadowResolution=1024;}
  },update(fields){
   const {frame:index,glow}=surfacePlayback(fields,meta);mat.setParameter('glow',glow);
   if(index===lastFrame)return;lastFrame=index;
   const data=tex.lock(),offset=index*meta.faces*2;
   for(let i=0;i<meta.faces;i++){data[i*4]=bytes[offset+i*2];data[i*4+1]=bytes[offset+i*2+1];data[i*4+3]=255;}
   tex.unlock();
  }};
}
