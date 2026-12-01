import * as pc from 'playcanvas';
import {GS_DEPTH_GLSL} from '../../src/features/gaussian-viewer/depth/gsDepthShader.ts';

export async function createSolidOverlay(app,layer,playback){
 const response=await fetch(playback.metadataUrl);if(!response.ok)throw Error('Solid metadata unavailable');
 const meta=await response.json(),responseBin=await fetch('/houdini-assets/solid/states.bin');
 if(!responseBin.ok)throw Error('Solid state history unavailable');
 const bytes=await responseBin.arrayBuffer();
 const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(digest!==meta.sha256)throw Error('Solid state integrity failed');
 const data=new Float32Array(bytes),[nt,nz,nx,nc]=meta.dimensions;
 if(data.length!==nt*nz*nx*nc)throw Error('Solid state shape mismatch');
 const s=meta.surface,c=meta.config,dx=c.cellSize,positions=[],indices=[],cells=[];
 for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
  if(!s.present[z][x])continue;
  const base=positions.length/3;
  for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]])positions.push(s.x[z][x]+c.translation[0]+a*dx*.48,s.height[z][x]+c.translation[1]+.015,s.z[z][x]+c.translation[2]+b*dx*.48);
  indices.push(base,base+1,base+2,base,base+2,base+3);cells.push([z,x]);
 }
 const colors=new Float32Array(cells.length*16),mesh=new pc.Mesh(app.graphicsDevice);
 mesh.setPositions(positions);mesh.setColors(colors);mesh.setIndices(indices);mesh.update(pc.PRIMITIVE_TRIANGLES);
 const material=new pc.ShaderMaterial({uniqueName:'Solid-surface-state',attributes:{aPosition:pc.SEMANTIC_POSITION,aColor:pc.SEMANTIC_COLOR},
  vertexGLSL:`attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;uniform mat4 matrix_view;varying vec4 vColor;varying float vDepth;void main(){vec4 p=matrix_model*vec4(aPosition,1.);gl_Position=matrix_viewProjection*p;vDepth=-(matrix_view*p).z;vColor=aColor;}`,
  fragmentGLSL:`precision highp float;${GS_DEPTH_GLSL} uniform sampler2D uDepth;uniform vec2 uViewport;uniform float uFarClip;uniform float uDepthOn;varying vec4 vColor;varying float vDepth;void main(){if(uDepthOn>.5&&vDepth>gsDepthMeters(texture2D(uDepth,gl_FragCoord.xy/uViewport),uFarClip)+.025)discard;gl_FragColor=vec4(vColor.rgb*vColor.a,vColor.a);}`});
 material.blendType=pc.BLEND_PREMULTIPLIED;material.depthTest=false;material.depthWrite=false;material.cull=pc.CULLFACE_NONE;
 const entity=new pc.Entity('Computed tabletop temperature and char');
 const instance=new pc.MeshInstance(mesh,material);instance.drawOrder=1990;
 entity.addComponent('render',{meshInstances:[instance],layers:[layer.id]});app.root.addChild(entity);
 let mode='char',last=-1,current;
 const canvas=document.getElementById('solid-map'),ctx=canvas.getContext('2d');
 const status=document.getElementById('solid-status');
 function seek(progress){
  const seconds=playback.firstTime+(playback.lastTime-playback.firstTime)*progress;
  const frame=Math.min(nt-1,Math.round(seconds/c.sampleSeconds));
  if(frame===last)return;last=frame;
  const row=meta.rows[frame];current={...row,sampleFrame:frame};
  ctx.fillStyle='#151a20';ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let i=0;i<cells.length;i++){
   const [z,x]=cells[i],offset=((frame*nz+z)*nx+x)*nc;
   const temp=data[offset],wood=data[offset+1],char=data[offset+2],burn=data[offset+6];
   const combustible=s.combustible[z][x];
   const heat=Math.min(1,Math.max(0,(temp-293.15)/650));
   const charFraction=Math.min(1,char/(c.material.density*c.material.layers[0]*c.material.charYield));
   const initialMass=c.material.density*c.material.layers.reduce((a,b)=>a+b,0),fuelFraction=Math.max(0,Math.min(1,wood/initialMass));
   let rgba=mode==='temperature'?[heat,0.15+0.3*(1-heat),1-heat,.85]:mode==='fuel'?[1-fuelFraction,fuelFraction,.08,.85]:[.035,.025,.02,charFraction*.8];
   if(!combustible)rgba=mode==='char'?[0,0,0,0]:[.3,.55,.65,.7];
   for(let v=0;v<4;v++)colors.set(rgba,i*16+v*4);
   ctx.fillStyle=!combustible?'#658994':burn>.5?'#ffb83e':charFraction>.1?`rgb(${55+heat*160},${40+heat*30},30)`:`rgb(${50+heat*180},${105-heat*40},${140-heat*100})`;
   ctx.fillRect(x/nx*canvas.width,z/nz*canvas.height,canvas.width/nx+0.5,canvas.height/nz+0.5);
  }
  mesh.setColors(colors);mesh.update(pc.PRIMITIVE_TRIANGLES);
  status.textContent=`模型时间 ${row.time.toFixed(0)} 秒 · ${row.time<c.pilot.duration?'点火加热中':'点火加热已移除'}\n热释放 ${(row.hrrW/1000).toFixed(2)} kW · 燃烧面积 ${row.burningAreaM2.toFixed(3)} m²\n剩余木材 ${row.woodKg.toFixed(3)} kg · 炭 ${row.charKg.toFixed(3)} kg\n固体最高 ${(row.maxTemperatureK-273.15).toFixed(0)} °C`;
 }
 document.getElementById('surface-mode').onchange=e=>{mode=e.target.value;entity.enabled=mode!=='off';last=-1;};
 function updateDepth(depth,camera){for(const [key,value] of Object.entries({uDepth:depth.texture,uViewport:[app.graphicsDevice.width,app.graphicsDevice.height],uFarClip:camera.camera.farClip,uNearClip:camera.camera.nearClip,uDepthOn:depth.active?1:0}))material.setParameter(key,value);}
 return {meta,entity,seek,updateDepth,info:()=>current,dispose(){entity.destroy();mesh.destroy();material.destroy();}};
}
