import * as pc from 'playcanvas';
// Renderer derived from frozen V2 viewer; the baseline file is unchanged.
import {Episode,Navigation} from './episode-v2.mjs';
import {ThermalEpisode} from './episode-v3-thermal.mjs';
import {CONDITIONS,ENGINES,SCRIPT} from './thermal-lab-plan.mjs';
import {policyInput} from './protocol.mjs';
import {createStoveAnomaly} from './stove-anomaly.mjs';
import {createVolume} from './volume.mjs';
import {createGasVolume} from '../../outputs/home_flat_model_v04/flame-volume.mjs';
import {Go2MeshRig} from '../../src/features/gaussian-viewer/robot/Go2MeshRig.ts';
import {Go2VisualAssetCache} from '../../src/features/gaussian-viewer/robot/Go2VisualAssetCache.ts';
import {GO2_JOINT_NAMES} from '../../src/features/gaussian-viewer/robot/go2RigDefinition.ts';
const $=id=>document.getElementById(id),canvas=$('scene');
const app=new pc.Application(canvas,{graphicsDeviceOptions:{antialias:true,alpha:false,preserveDrawingBuffer:true}});
app.setCanvasFillMode(pc.FILLMODE_NONE);app.setCanvasResolution(pc.RESOLUTION_FIXED,960,540);app.graphicsDevice.maxPixelRatio=1;
app.scene.ambientLight=new pc.Color(.62,.66,.72);app.scene.toneMapping=pc.TONEMAP_ACES;app.scene.gammaCorrection=pc.GAMMA_SRGB;
const camera=new pc.Entity('Episode camera');camera.addComponent('camera',{clearColor:new pc.Color(.11,.14,.18),fov:65,nearClip:.025,farClip:25});app.root.addChild(camera);camera.camera.requestSceneDepthMap(true);
for(const [pos,intensity] of [[[5,4,-2],1.6],[[8,4,-7],1.2]]){const light=new pc.Entity('Room fill');light.addComponent('light',{type:'directional',intensity,castShadows:false});light.setPosition(...pos);light.lookAt(4,0,-4);app.root.addChild(light);}
const scratch=document.createElement('canvas');scratch.width=960;scratch.height=540;const ctx=scratch.getContext('2d',{willReadFrequently:true});
let episode,nav,volume,rig,room,loaded=false,advancing=false,capturing=false,busy=false,view='fixed',displayPass='rgb',policy=null,lastPackets=[],lastSaved=null;
let materialRows=[],baselines=new Map(),runtimeErrors=[];
const liveViews=['fixed','robot','thermal'],liveContexts=Object.fromEntries(liveViews.map(v=>[v,$('live-'+v).getContext('2d')]));
let liveIndex=0;
window.addEventListener('error',e=>{runtimeErrors.push(String(e.message));$('error').textContent=runtimeErrors.join('\n');});
const rawVertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;void main(){gl_Position=matrix_viewProjection*matrix_model*vec4(aPosition,1.);}`;
const rawFragment=`precision highp float;uniform vec3 uColor;void main(){gl_FragColor=vec4(uColor,1.);}`;
function flat(name,color){const mat=new pc.ShaderMaterial({uniqueName:name,attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:rawVertex,fragmentGLSL:rawFragment});mat.setParameter('uColor',color);mat.cull=pc.CULLFACE_NONE;return mat;}
const cold=flat('episode-cold',[.08,.0064,.276]),hotTv=flat('episode-tv',[1,1,0]),hotStove=flat('episode-stove',[1,1,0]);
const masks={other:flat('episode-mask-other',[0,0,0]),tv:flat('episode-mask-tv',[1,0,0]),stove:flat('episode-mask-stove',[0,0,1])};
const gas=[[9.11,.959,-6.597],[9.11,.959,-7.003]].map((c,i)=>createGasVolume(app,c,i));
const anomaly=createStoveAnomaly(app);
const screen=new pc.Entity('Temporary overhead occluder');const screenMaterial=new pc.StandardMaterial();screenMaterial.diffuse=new pc.Color(.28,.31,.34);screenMaterial.update();screen.addComponent('render',{type:'box',material:screenMaterial});screen.setPosition(5.50,1.52,-4.03);screen.setLocalScale(.12,1.65,.85);screen.enabled=false;app.root.addChild(screen);
function tag(node){for(let n=node;n;n=n.parent){if(n.name.startsWith('F_appliance_tv'))return 'tv';if(n.name==='F_appliance_hob'||n.name.startsWith('STOVE_'))return 'stove';}return 'other';}
function poseFor(kind){
 const kitchen=episode.kitchen;
 if(kind==='fixed')return kitchen?{position:[7.9,2.2,-5.6],target:[9.1,.96,-6.8]}:{position:[6.65,2.25,-3.3],target:[4.6,.95,-3.9]};
 const [x,z]=episode.robot;return {position:[x,.50,z],target:kitchen?[9.11,1,-6.8]:[4.25,1.35,-4.43]};
}
function setView(kind,pass='rgb'){
 displayPass=pass;const p=poseFor(kind);camera.setPosition(...p.position);camera.lookAt(...p.target);camera.camera.clearColor=pass==='rgb'?new pc.Color(.11,.14,.18):new pc.Color(0,0,0);
 rig.robotRoot.enabled=kind==='fixed'&&pass==='rgb';
 for(const row of materialRows)row.instance.material=pass==='rgb'?row.original:pass==='mask'?masks[row.tag]:row.tag==='tv'?hotTv:row.tag==='stove'?hotStove:cold;
 volume.entity.enabled=pass==='rgb'&&(episode.fields().flame>1e-4||episode.fields().smoke>1e-4);
 for(const g of gas)g.entity.enabled=pass==='rgb'&&episode.fields().burner>0;
 anomaly.entity.enabled=pass==='rgb'&&episode.fields().stoveFlame>0;
 return p;
}
function sync(){
 if(!loaded)return;const s=episode.state(),f=s.fields;
 volume.update(f);for(const g of gas)g.update(s.simTime,{level:f.burner,spread:1});anomaly.update(s.simTime,f.stoveFlame);
 screen.enabled=s.simTime<episode.config.occlusionUntil;
 const pixelsNode=room.findByName('F_appliance_tv_pixels');if(pixelsNode)pixelsNode.enabled=episode.kitchen||s.simTime<44/24;
 for(const [m,h] of [[hotTv,.08+.92*f.heat],[hotStove,.08+.92*f.stoveHeat]])m.setParameter('uColor',[h,h*h,.3*(1-h)]);
 const q=new pc.Quat().setFromEulerAngles(0,s.heading*180/Math.PI,0);
 const walking=s.pending?.type==='moveTo';
 rig.applyPose({sequence:s.tick,simulationTime:s.simTime,wallTime:0,rootPosition:[s.robot[0],.32,s.robot[1]],rootOrientation:[q.x,q.y,q.z,q.w],joints:GO2_JOINT_NAMES.map((name,i)=>({name,position:i%3===0?0:i%3===1?.8+(walking?.12*Math.sin(s.simTime*8+Math.floor(i/3)*Math.PI):0):-1.5}))});
 if(!capturing)setView(view==='thermal'?'robot':view,view==='thermal'?'thermal':'rgb');else{volume.entity.enabled=displayPass==='rgb'&&volume.entity.enabled;anomaly.entity.enabled=displayPass==='rgb'&&anomaly.entity.enabled;gas.forEach(g=>{g.entity.enabled=displayPass==='rgb'&&g.entity.enabled;});}
 $('time').textContent=`t = ${s.simTime.toFixed(2)} s · tick ${s.tick}`;$('resource').textContent=`资源 ${s.resources.toFixed(1)}`;$('pose').textContent=`(${s.robot.map(v=>v.toFixed(2)).join(', ')}) m`;$('phase').textContent=s.done?s.outcome.conclusion:s.pending?.type??'等待观察';
}
app.on('update',()=>sync());app.start();
app.on('frameend',()=>{
 if(!loaded||capturing)return;
 const available=episode.sensorAvailable(view==='thermal'?'robot-thermal':view==='fixed'?'fixed-rgb':'robot-rgb'),context=liveContexts[view];
 if(available)context.drawImage(canvas,0,0);else{context.fillStyle='#080d15';context.fillRect(0,0,960,540);context.fillStyle='#b5c5d6';context.font='24px sans-serif';context.fillText('传感器缺帧 · 无当前图像',300,270);}
 $('live-'+view+'-caption').textContent=`${available?'实时预览':'传感器缺帧'} · t=${episode.time.toFixed(2)} s · tick ${episode.tick}${view==='thermal'?' · 相对表面热状态':''}`;
 view=liveViews[++liveIndex%liveViews.length];
});
const frame=()=>new Promise(resolve=>app.once('frameend',resolve));
async function settle(){await frame();await frame();}
function pixels(){ctx.drawImage(canvas,0,0,960,540);return ctx.getImageData(0,0,960,540).data;}
function cueFrom(image,mask,baseline,thermal){
 const result={};
 for(const [id,ch] of [['tv',0],['stove',2]]){
  let count=0,hot=0,heat=0,changed=0,warm=0,blue=0,warmAll=0,blueAll=0,minX=960,maxX=0,minY=540,maxY=0;
  for(let i=0;i<mask.length;i+=4)if(mask[i+ch]>220&&mask[i+(ch===0?2:0)]<30){const p=i/4,x=p%960,y=Math.floor(p/960);count++;minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);if(thermal){hot+=image[i]>62?1:0;heat+=Math.max(0,(image[i]/255-.08)/.92);}}
  // RGB region includes the plume above the mapped object. Mask is geometric metadata, not a fire label.
  let samples=0;
  if(count>30){const top=Math.max(0,minY-Math.round((maxY-minY)*(id==='stove'?2:.9)));for(let y=top;y<=maxY;y++)for(let x=Math.max(0,minX-20);x<=Math.min(959,maxX+20);x++){const i=(y*960+x)*4;samples++;const warmPixel=image[i]>140&&image[i]>image[i+1]*1.12&&image[i+1]>image[i+2]*1.15,bluePixel=image[i+2]>100&&image[i+2]>image[i]*1.3&&image[i+2]>image[i+1]*1.1;warmAll+=warmPixel?1:0;blueAll+=bluePixel?1:0;if(baseline&&Math.abs(image[i]-baseline[i])+Math.abs(image[i+1]-baseline[i+1])+Math.abs(image[i+2]-baseline[i+2])>65){changed++;if(warmPixel)warm++;if(bluePixel)blue++;}}}
  result[id]={visible:count>80,visiblePixels:count,hotFraction:thermal&&count?hot/count:0,meanHeat:thermal&&count?heat/count:0,changeFraction:samples?changed/samples:0,warmChangeFraction:samples?warm/samples:0,blueChangeFraction:samples?blue/samples:0,warmFraction:samples?warmAll/samples:0,blueFraction:samples?blueAll/samples:0};
 }
 return result;
}
async function observe(){
 if(!loaded)throw Error('not loaded');capturing=true;$('live-status').textContent='正在采集同一仿真时刻的三路图像';const tick=episode.tick,packets=[];
 try{
  sync();
  for(const sensorId of ['fixed-rgb','robot-rgb','robot-thermal']){
   if(!episode.sensorAvailable(sensorId)){const packet={episodeId:episode.id,tick,simTime:episode.time,sensorId,capturedAt:new Date().toISOString(),valid:false,unavailableReason:'sensor-unavailable',image:null,cues:{}};packets.push(packet);continue;}
   const kind=sensorId==='fixed-rgb'?'fixed':'robot',thermal=sensorId==='robot-thermal',pose=setView(kind,thermal?'thermal':'rgb');await settle();
   const data=pixels(),image=canvas.toDataURL('image/png'),key=sensorId+JSON.stringify(pose.position);
   setView(kind,'mask');await settle();const mask=pixels();
   const cues=cueFrom(data,mask,baselines.get(key),thermal);if(!baselines.has(key))baselines.set(key,new Uint8ClampedArray(data));
   if(episode.tick!==tick)throw Error('world advanced during synchronized capture');
   const packet={episodeId:episode.id,tick,simTime:episode.time,sensorId,capturedAt:new Date().toISOString(),valid:true,width:960,height:540,pose,fov:65,near:.025,far:25,projectionMatrix:Array.from(camera.camera.projectionMatrix.data),viewMatrix:Array.from(camera.camera.viewMatrix.data),image,cues,
    model:thermal?'geometry-surface-relative-heat-v1':'playcanvas-rgb-v1',perception:'handwritten pixel/change statistics in static mapped-object regions; no learned detector'};
   packets.push(packet);
  }
  episode.recordObservation(packets);lastPackets=packets;return packets;
 }finally{capturing=false;$('live-status').textContent='随动作更新 · 各视角标注各自时间';sync();}
}

let batchId=null,currentSession=null,executionIndex=0,completed=[],currentCaptures=[],stopRequested=false;
const post=async(route,data)=>{const r=await fetch('/api/lab/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({batchId,...data})});const result=await r.json();if(!r.ok)throw Error(result.error??`HTTP ${r.status}`);return result;};
async function captureStep(index){
 const packets=await observe();
 const preview=await post('capture',{episodeId:episode.id,...policyInput(episode.proprioception(),packets)});
 currentCaptures.push({index,label:SCRIPT[index].label,tick:episode.tick,packets:structuredClone(packets),...preview});
 $('context').textContent=JSON.stringify(preview.context,null,2);$('request').textContent=JSON.stringify(preview.inspection,null,2);
 $('receipt').textContent=JSON.stringify(preview.context.taskLedger,null,2);
}
async function executeStep(action){
 const startedTick=episode.tick,from=[...episode.robot];episode.command(action);
 while(episode.pending&&!episode.done){episode.step();if(episode.tick%20===0){sync();await frame();}}
 await post('executed',{episodeId:episode.id,fact:{index:executionIndex++,startedTick,endedTick:episode.tick,
  action,result:episode.lastResult,from,to:[...episode.robot],mapVersion:currentSession.mapVersion}});
 sync();
}
async function runOne(condition,engine){
 currentSession=await post('session',{condition:condition.id,engine});
 episode=new (engine==='v2'?Episode:ThermalEpisode)(nav,{scenario:'tv',...condition.config},17,currentSession.episodeId);
 executionIndex=0;currentCaptures=[];baselines.clear();lastPackets=[];sync();
 $('working').textContent=`${condition.label} · ${engine==='v2'?'V2 基线':'连续热响应'}`;
 for(let i=0;i<SCRIPT.length;i++){
  $('status').textContent=`${condition.label} / ${engine} · ${i+1}/${SCRIPT.length} · ${SCRIPT[i].label}`;
  if(SCRIPT[i].action)await executeStep(SCRIPT[i].action);
  await captureStep(i);
 }
 const saved=await post('save',{episodeId:episode.id,log:episode.export()});
 // Keep references, not hundreds of base64 image strings, in the browser review.
 const captures=currentCaptures.map((c,i)=>({...c,packets:c.packets.map((p,j)=>({...p,image:p.valid?saved.url+`sensor-${String(i*3+j).padStart(3,'0')}.png`:null}))}));
 completed.push({condition:condition.id,engine,captures,saved});currentCaptures=[];
 $('saved').textContent=`已保存 ${completed.length} 个过程 · ${saved.path}`;review();
}
function controls(disabled){for(const id of ['run-pair','run-all','condition','load-latest'])$(id).disabled=disabled;$('stop').disabled=!disabled;}
async function run(all){
 if(busy)return;busy=true;stopRequested=false;controls(true);
 $('error').textContent='';
 try{
  ({batchId}=await post('batch',{}));completed=[];
  const conditions=all?CONDITIONS:CONDITIONS.filter(c=>c.id===$('condition').value);
  for(const c of conditions){for(const engine of ENGINES){if(stopRequested)break;await runOne(c,engine);}if(stopRequested)break;}
  $('status').textContent=`${stopRequested?'已停止':'采集完成'} · ${completed.length} 个过程 · ${completed.length*SCRIPT.length*3} 张图像 · 模型调用 0`;
 }catch(e){runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;console.error(e);}
 finally{busy=false;controls(false);review();}
}
function review(){
 const condition=$('review-condition').value,index=Number($('sample').value),engine=$('input-engine').value;
 $('sample-label').textContent=`${index+1}/${SCRIPT.length} · ${SCRIPT[index].label}`;
 for(const e of ENGINES){
  const row=completed.find(r=>r.condition===condition&&r.engine===e),capture=row?.captures[index];
  $('caption-'+e).textContent=capture?`${e==='v2'?'V2 基线':'连续热响应'} · t=${(capture.tick*.05).toFixed(2)} s · tick ${capture.tick}`:'尚未采集';
  for(let j=0;j<3;j++){
   const image=$(`image-${e}-${j}`),packet=capture?.packets[j];image.hidden=!packet?.valid;
   if(packet?.valid){image.src=packet.image;image.alt=`${e} ${packet.sensorId} ${SCRIPT[index].label}`;}
  }
 }
 const selected=completed.find(r=>r.condition===condition&&r.engine===engine)?.captures[index];
 if(selected){
  $('context').textContent=JSON.stringify(selected.context,null,2);$('request').textContent=JSON.stringify(selected.inspection,null,2);
  $('receipt').textContent=JSON.stringify(selected.context.taskLedger,null,2);
  const history=selected.context.observations.historical;
  $('history').replaceChildren(...history.map(g=>{
   const section=document.createElement('section'),label=document.createElement('p');label.textContent=`历史 t=${(g.captureTick*.05).toFixed(2)} s · ${g.selectionReason}`;section.append(label);
   const source=completed.find(r=>r.condition===condition&&r.engine===engine)?.captures.find(c=>c.tick===g.captureTick);
   for(const p of source?.packets??[]){const img=document.createElement('img');img.alt=`历史 ${p.sensorId} tick ${p.tick}`;if(p.valid)img.src=p.image;section.append(img);}
   return section;
  }));
  $('input-caption').textContent=`${engine} · 当前 t=${(selected.tick*.05).toFixed(2)} s · 输入图像 ${selected.context.observations.imageCount} 张 · 本地预览，未发送`;
 }
}
$('run-pair').onclick=()=>run(false);$('run-all').onclick=()=>run(true);$('stop').onclick=()=>{stopRequested=true;$('status').textContent='将在当前过程保存后停止';};
async function loadLatest(){
 const catalog=await fetch('/api/lab/catalog').then(r=>r.json());if(!catalog.length)return;
 const id=catalog[0].id,manifest=await fetch(`/lab-artifacts/${id}/manifest.json`).then(r=>r.json()),rows=[];
 for(const saved of manifest.runs){
  const [log,contexts,inspections]=await Promise.all(['episode.json','public-contexts.json','request-previews.json'].map(f=>fetch(saved.url+f).then(r=>r.json())));
  rows.push({condition:saved.condition,engine:saved.engine,saved,captures:contexts.map((context,i)=>({index:i,label:manifest.script[i].label,tick:context.proprioception.tick,context,inspection:inspections[i],
   packets:log.observations.slice(i*3,i*3+3).map(p=>({...p,image:p.valid?saved.url+p.image.file:null}))}))});
 }
 completed=rows;batchId=id;$('status').textContent=`已打开保存记录 · ${rows.length} 个过程 · 模型调用 0`;$('saved').textContent=id;review();
}
$('load-latest').onclick=async()=>{if(busy)return;try{await loadLatest();}catch(e){$('error').textContent=e.message;}};
for(const id of ['review-condition','sample','input-engine'])$(id).oninput=review;
async function main(){
 for(const id of ['condition','review-condition'])$(id).innerHTML=CONDITIONS.map(c=>`<option value="${c.id}">${c.label}</option>`).join('');
 controls(true);nav=new Navigation(await fetch('/episode-data/navigation.json').then(r=>r.json()));
 room=await new Promise((resolve,reject)=>app.assets.loadFromUrl('/apartment/Qiju80_Flat_v04.glb','container',(e,a)=>e?reject(e):resolve(a.resource.instantiateRenderEntity())));app.root.addChild(room);
 for(const component of room.findComponents('render'))for(const instance of component.meshInstances)materialRows.push({instance,original:instance.material,tag:tag(component.entity)});
 for(const instance of screen.render.meshInstances)materialRows.push({instance,original:screenMaterial,tag:'other'});
 volume=await createVolume(app,'/episode-data/volume',p=>{$('status').textContent=`载入三维烟火 ${Math.round(p*100)}%`;});
 rig=new Go2MeshRig(app,app.root,new Go2VisualAssetCache(app),'official-mesh');while(rig.getStatus().phase==='loading')await frame();
 episode=new ThermalEpisode(nav,{scenario:'tv'},17,'preview');loaded=true;sync();controls(false);$('status').textContent='就绪 · 请选择成对采集或五组采集';
 await loadLatest();
 window.thermalLabDiagnostics={get ready(){return loaded&&!busy},get errors(){return runtimeErrors},get batchId(){return batchId},
  get completed(){return completed.map(({condition,engine,saved})=>({condition,engine,saved}))},get state(){return episode.state()}};
}
main().catch(e=>{runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;console.error(e);});
