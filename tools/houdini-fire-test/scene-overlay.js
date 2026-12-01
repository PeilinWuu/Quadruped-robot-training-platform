import * as pc from 'playcanvas';
import {createCharProjection} from './char-projection.js';
import {GS_DEPTH_GLSL} from '../../src/features/gaussian-viewer/depth/gsDepthShader.ts';
const base='/houdini-assets/scene-fire/';
async function get(path){const r=await fetch(base+path);if(!r.ok)throw Error(`Scene fire asset missing: ${path}`);return r;}
async function verified(path,hash){const b=await(await get(path)).arrayBuffer();const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');if(h!==hash)throw Error('Scene asset hash mismatch: '+path);return b;}
export async function createSceneOverlay(app,layer,playback){
 const simulation=playback.sceneSimulation||'simulation';
 const meta=await(await get(simulation+'/metadata.json')).json();
 const geometry=await(await get('overlay.json')).json();
 if(geometry.surfaceHash!==meta.inputHashes['surfaces.npz']||playback.solidStateSha256!==meta.sha256)throw Error('Scene geometry, solid state and gas cache are from different runs');
 const data=new Float32Array(await verified(simulation+'/states.bin',meta.sha256));
 const positions=new Float32Array(await verified('overlay-positions.bin',geometry.positionHash));
 const patches=new Uint32Array(await verified('overlay-patches.bin',geometry.patchHash));
 const [frames,count,channels]=meta.dimensions;
 const colors=new Float32Array(patches.length*4),patchColors=new Float32Array(count*4);
 const legacyVisuals=new URLSearchParams(location.search).get('render')==='legacy';
 const projection=legacyVisuals?null:await createCharProjection(app,layer,geometry.surfaceHash);
 const burns=new Float32Array(count);
 const mesh=new pc.Mesh(app.graphicsDevice);mesh.setPositions(positions);mesh.setColors(colors);mesh.update(pc.PRIMITIVE_TRIANGLES);
 const material=new pc.ShaderMaterial({uniqueName:'Scene-fire-surface-triangles',attributes:{aPosition:pc.SEMANTIC_POSITION,aColor:pc.SEMANTIC_COLOR},
  vertexGLSL:`attribute vec3 aPosition;attribute vec4 aColor;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;uniform mat4 matrix_view;varying vec4 vColor;varying float vDepth;void main(){vec4 p=matrix_model*vec4(aPosition,1.);gl_Position=matrix_viewProjection*p;vDepth=-(matrix_view*p).z;vColor=aColor;}`,
  fragmentGLSL:`precision highp float;${GS_DEPTH_GLSL}uniform sampler2D uDepth;uniform vec2 uViewport;uniform float uFarClip;uniform float uDepthOn;varying vec4 vColor;varying float vDepth;void main(){if(uDepthOn>.5&&vDepth>gsDepthMeters(texture2D(uDepth,gl_FragCoord.xy/uViewport),uFarClip)+.018)discard;gl_FragColor=vec4(vColor.rgb*vColor.a,vColor.a);}`});
 material.blendType=pc.BLEND_MULTIPLICATIVE;material.depthTest=false;material.depthWrite=false;material.cull=pc.CULLFACE_NONE;
 const entity=new pc.Entity('Scene-instance burning surfaces');const mi=new pc.MeshInstance(mesh,material);mi.drawOrder=1990;
 entity.addComponent('render',{meshInstances:[mi],layers:[layer.id]});app.root.addChild(entity);if(projection)entity.addChild(projection.entity);
 const modeSelect=document.getElementById('surface-mode');
 modeSelect.add(new Option('物体归属','objects'));modeSelect.add(new Option('跨物体受热','heat'));
 if(meta.patchMaterials)modeSelect.add(new Option('材质假设：座面 / 木架','material'));
 if(meta.patchFirstIgnition){modeSelect.add(new Option('燃烧前沿：预热 / 明火 / 烧后','front'));modeSelect.add(new Option('着火先后顺序','ignition'));}
 const status=document.getElementById('solid-status'),canvas=document.getElementById('solid-map'),ctx=canvas.getContext('2d');
 const palette=[[.9,.25,.2],[.15,.7,.95],[.9,.7,.1],[.6,.3,.95],[.2,.9,.45],[.95,.4,.75],[.3,.65,.55],[.75,.55,.25],[.45,.55,.95],[.9,.5,.2]];
 let mode='char',last=-1,current;
 modeSelect.onchange=()=>{mode=modeSelect.value;material.blendType=mode==='char'?pc.BLEND_MULTIPLICATIVE:pc.BLEND_PREMULTIPLIED;last=-1;};
 function seek(progress){
  const time=playback.firstTime+progress*(playback.lastTime-playback.firstTime);
  const f=Math.min(frames-1,Math.round(time/meta.config.sampleSeconds));if(last===f)return;last=f;
  const row=meta.rows[f],centroid=[0,0,0];let total=0;
  ctx.fillStyle='#151a20';ctx.fillRect(0,0,canvas.width,canvas.height);
  for(let i=0;i<count;i++){
   const off=(f*count+i)*channels,temp=data[off],char=data[off+2],hrr=data[off+5],cross=data[off+8];
   const obj=meta.objects.findIndex(o=>o.id===geometry.owner[i]);const hue=palette[obj%palette.length];
   const charIndex=meta.channels.indexOf('surfaceCharKgM2');
   const hot=Math.max(0,Math.min(1,(temp-293)/700)),burned=Math.min(1,charIndex>=0?data[off+charIndex]/Math.max(meta.patchSurfaceCharCapacity[i],1e-8):char/.1);
   burns[i]=burned;
   const fuel0=data[i*channels+1],fuel=Math.min(1,data[off+1]/Math.max(fuel0,1e-8));
   let color=mode==='objects'?[...hue,.65]:mode==='temperature'?[hot,.1+.25*(1-hot),1-hot,.8]:mode==='heat'?[Math.min(1,cross/20000),.1,.3,.8]:mode==='fuel'?[1-fuel,fuel,.05,.8]:[1-.55*burned,1-.62*burned,1-.67*burned,1];
   if(mode==='material')color=meta.patchMaterials[i]==='wood'?[.65,.32,.1,.7]:meta.patchMaterials[i]==='coated_foam'?[.18,.85,.5,.8]:meta.patchMaterials[i]==='barrier_foam'?[.75,.35,.95,.8]:[.1,.65,1,.8];
   if(mode==='front'){
    const burnedBefore=meta.patchFirstIgnition[i]>=0&&meta.patchFirstIgnition[i]<=time;
    color=hrr>0?[1,.28,.015,.85]:burnedBefore?[.18,.12,.10,.65]:temp>353?[1,.75,.06,Math.min(.75,(temp-353)/180)]:[0,0,0,0];
   }
   if(mode==='ignition'){
    const first=meta.patchFirstIgnition[i],t=Math.min(1,first/meta.config.pilot.duration);
    color=first<0||first>time?[0,0,0,0]:meta.patchPilotMask[i]?[.15,.75,1,.85]:[1,1-t,.08,.85];
   }
   patchColors.set(color,i*4);
   const p=geometry.position[i],power=hrr*geometry.area[i];for(let k=0;k<3;k++)centroid[k]+=p[k]*power;total+=power;
   ctx.fillStyle=hrr>0?'#ffb039':`rgb(${hue.map(v=>Math.round(v*150)).join(',')})`;
   ctx.fillRect((p[0]-1.8)/2.3*canvas.width,(p[2]-2.3)/4.1*canvas.height,2,2);
  }
  for(let v=0;v<patches.length;v++)colors.set(patchColors.subarray(patches[v]*4,patches[v]*4+4),v*4);
  entity.render.enabled=mode!=='char'||legacyVisuals;
  if(projection){projection.entity.enabled=mode==='char';if(mode==='char')projection.update(burns);}
  mesh.setColors(colors);mesh.update(pc.PRIMITIVE_TRIANGLES);
  current={...row,centroid:total>0?centroid.map(v=>v/total):meta.config.pilot.position};
  const names={table:'桌',chair:'椅'};
  status.textContent=`模型时间 ${row.time.toFixed(0)} 秒 · ${row.time<meta.config.pilot.duration?'初始点火加热中':'初始点火已撤除'}\n总热释放 ${(row.hrrW/1000).toFixed(1)} kW · 累计着火 ${row.ignitedObjects}/10 件\n`+row.objects.map(o=>`${names[meta.objects.find(x=>x.id===o.id).label]||'物'} #${o.id}: ${(o.hrrW/1000).toFixed(1)} kW / ${(o.maxTemperatureK-273).toFixed(0)}°C`).join('\n');
  if(row.ignitedOutsidePilotM2!==undefined)status.textContent+=`\n点火区外累计着火 ${row.ignitedOutsidePilotM2.toFixed(3)} m²\n外部加热累计 ${(row.pilotEnergyJ/1000).toFixed(1)} kJ`;
  if(meta.patchMaterials){
   const owner=meta.config.pilot.instance;
   for(const [name,predicate] of [['座垫',(i)=>meta.patchMaterials[i]!=='wood'],['木架',(i)=>meta.patchMaterials[i]==='wood'],['下部支撑',(i)=>meta.patchMaterials[i]==='wood'&&geometry.position[i][1]<.32]]){
    let power=0,maxK=293.15,loss=0;
    for(let i=0;i<count;i++)if(geometry.owner[i]===owner&&predicate(i)){
     const off=(f*count+i)*channels;power+=data[off+5]*geometry.area[i];maxK=Math.max(maxK,data[off]);loss+=(data[i*channels+1]-data[off+1])*geometry.area[i];
    }
    status.textContent+=`\n${name}: ${(power/1000).toFixed(2)} kW · ${(maxK-273.15).toFixed(0)}℃ · 热解 ${(Math.max(0,loss)*1000).toFixed(1)} g`;
   }
  }
  if(mode==='front')status.textContent+='\n黄色：预热 · 橙色：明火 · 棕色：烧后';
  if(mode==='ignition')status.textContent+='\n蓝色：直接加热区 · 黄→红：较早→较晚着火（0–60 s）';
 }
 function updateDepth(depth,camera){projection?.depth(depth,camera);for(const [key,value] of Object.entries({uDepth:depth.texture,uViewport:[app.graphicsDevice.width,app.graphicsDevice.height],uFarClip:camera.camera.farClip,uNearClip:camera.camera.nearClip,uDepthOn:depth.active?1:0}))material.setParameter(key,value);}
 return {entity,meta,geometry,seek,updateDepth,setAppearanceEnabled:on=>projection?.setEnabled(on),info:()=>current,dispose(){projection?.dispose();entity.destroy();mesh.destroy();material.destroy();}};
}
