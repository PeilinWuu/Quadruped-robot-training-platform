import * as pc from 'playcanvas';
import {GS_DEPTH_GLSL} from '../../src/features/gaussian-viewer/depth/gsDepthShader';

// Diagnostic points are solid source nodes, never generated gas particles.
export async function createGsSourceOverlay(app,layer,base){
 const response=await fetch(base+'solid-debug.json');if(!response.ok)throw Error('Missing solid diagnostics');
 const meta=await response.json();const data=await fetch(base+'solid-debug.bin');if(!data.ok)throw Error('Missing solid diagnostic states');
 const bytes=new Uint8Array(await data.arrayBuffer()),n=meta.position.length;
 if(bytes.length!==meta.frames*n*2)throw Error('Invalid solid diagnostic byte count');
 const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(hash!==meta.sha256)throw Error('Solid diagnostic integrity failed');
 let motion=null;
 if(meta.bakedMotion){const m=meta.bakedMotion,r=await fetch(base+m.surfaceFile);if(!r.ok)throw Error('Missing moving surface diagnostics');const buffer=await r.arrayBuffer();
  const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(x=>x.toString(16).padStart(2,'0')).join('');
  if(h!==m.surfaceHash||buffer.byteLength!==meta.frames*n*3*4)throw Error('Invalid moving surface diagnostics');motion=new Float32Array(buffer);}
 let temperatures=null;
 if(meta.temperatureFile){const response=await fetch(base+meta.temperatureFile);if(!response.ok)throw Error('Missing surface temperatures');const b=await response.arrayBuffer();
  const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  if(h!==meta.temperatureHash||b.byteLength!==meta.frames*n*2)throw Error('Surface temperature integrity failed');temperatures=new Uint16Array(b);}
 const mesh=new pc.Mesh(app.graphicsDevice);mesh.setPositions(meta.position.flat());
 const colors=new Uint8Array(n*4);mesh.setColors32(colors);mesh.update(pc.PRIMITIVE_POINTS);
 const material=new pc.ShaderMaterial({uniqueName:'GS-source-diagnostic',attributes:{aPosition:pc.SEMANTIC_POSITION,aColor:pc.SEMANTIC_COLOR},
 vertexGLSL:`attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec4 vColor;varying vec3 vWorld;void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;vColor=aColor;gl_Position=matrix_viewProjection*p;gl_PointSize=4.;}`,
 fragmentGLSL:`precision highp float;${GS_DEPTH_GLSL}
 varying vec4 vColor;varying vec3 vWorld;uniform sampler2D uDepth;uniform vec2 uViewport;uniform float uFarClip;uniform float uDepthOn;uniform mat4 matrix_view;
 void main(){if(length(gl_PointCoord-vec2(.5))>.5)discard;if(uDepthOn>.5){float d=gsDepthMeters(texture2D(uDepth,gl_FragCoord.xy/uViewport),uFarClip);if(-(matrix_view*vec4(vWorld,1.)).z>d+.025)discard;}gl_FragColor=vColor;}`});
 material.blendType=pc.BLEND_NORMAL;material.depthTest=false;material.depthWrite=false;material.cull=pc.CULLFACE_NONE;
 const instance=new pc.MeshInstance(mesh,material);instance.drawOrder=2010;
 const entity=new pc.Entity('GS surface burning diagnostic');entity.addComponent('render',{meshInstances:[instance],layers:[layer.id]});app.root.addChild(entity);entity.enabled=false;
 let previous=-1,materialMode=false,heatMode=false;
 const roomColors={seat_cover_foam:[85,225,125,255],wood_back:[245,170,70,255],wood_frame:[90,150,255,255],table_wood:[185,100,55,255],cabinet_wood:[180,90,40,255],paper:[240,225,160,255],wet_organic:[80,175,200,255],inert:[150,150,155,255]};
 function seek(index){index=Math.max(0,Math.min(meta.frames-1,index));if(index===previous)return;previous=index;const frame=Math.round(index);
  for(let i=0;i<n;i++){const active=bytes[(frame*n+i)*2]>0;const fuel=bytes[(frame*n+i)*2+1]/255;
   const hot=temperatures?Math.max(0,Math.min(1,(temperatures[frame*n+i]-293.15)/500)):0;
   colors.set(heatMode&&temperatures?[Math.round(40+215*hot),Math.round(120*(1-hot)),Math.round(240*(1-hot)),255]:materialMode&&meta.materials?(roomColors[meta.materialNames?.[meta.materials[i]]]||[[85,225,125,255],[245,170,70,255],[90,150,255,255],[185,100,55,255]][meta.materials[i]]||[190,100,185,255]):active?[255,170,20,255]:fuel<.98?[45,30,22,255]:[40,Math.round(80+60*fuel),180,255],i*4);}
  if(motion){const a=Math.floor(index),b=Math.min(a+1,meta.frames-1),t=index-a,positions=new Float32Array(n*3);
   for(let j=0;j<positions.length;j++)positions[j]=motion[a*n*3+j]*(1-t)+motion[b*n*3+j]*t;mesh.setPositions(positions);}
  else if(meta.motion){const m=meta.motion,s=Math.max(0,Math.min(1,(m.damage[frame]-.25)/.75))*.65;
   mesh.setPositions(meta.position.flatMap(p=>{const y=Math.max(0,p[1]-m.pivot),q=y/m.height;return [p[0]+.18*s*q*q,m.pivot+y*(1-s),p[2]+.08*s*q*q];}));}
  mesh.setColors32(colors);mesh.update(pc.PRIMITIVE_POINTS);
 }
 function updateDepth(depth,camera,on){material.setParameter('uDepth',depth.texture);material.setParameter('uViewport',[app.graphicsDevice.width,app.graphicsDevice.height]);material.setParameter('uFarClip',camera.camera.farClip);material.setParameter('uDepthOn',on&&depth.active?1:0);}
 function dispose(){entity.destroy();mesh.destroy();material.destroy();}
 function setMaterialMode(on){if(materialMode===on)return;materialMode=on;const i=previous;previous=-1;seek(i);}
 function setHeatMode(on){if(heatMode===on)return;heatMode=on;const i=previous;previous=-1;seek(i);}
 const objectCenters=Object.fromEntries([...new Set(meta.owner||[])].map(id=>{
  const points=meta.position.filter((_,i)=>meta.owner[i]===id);
  return [id,points.reduce((c,p)=>c.map((v,j)=>v+p[j]/points.length),[0,0,0])];
 }));
 seek(0);return {entity,seek,setMaterialMode,setHeatMode,updateDepth,dispose,objectCenters};
}
