import * as pc from 'playcanvas';
import {Episode,Navigation,replay} from './episode-v2.mjs';
import {RulePolicy} from './policy-v2.mjs';
import {policyInput} from './protocol.mjs';
import {DEVELOPMENT,getCase,SUITE_VERSION} from './suite.mjs';
import {createStoveAnomaly} from './stove-anomaly.mjs';
import {createObserver} from './observer.mjs';
import {createVolume} from './volume.mjs';
import {createGasVolume} from '../../outputs/home_flat_model_v04/flame-volume.mjs';
import {Go2MeshRig} from '../../src/features/gaussian-viewer/robot/Go2MeshRig.ts';
import {Go2VisualAssetCache} from '../../src/features/gaussian-viewer/robot/Go2VisualAssetCache.ts';
import {GO2_JOINT_NAMES} from '../../src/features/gaussian-viewer/robot/go2RigDefinition.ts';
const $=id=>document.getElementById(id),canvas=$('scene');
const observer=createObserver();
const app=new pc.Application(canvas,{graphicsDeviceOptions:{antialias:true,alpha:false,preserveDrawingBuffer:true}});
app.setCanvasFillMode(pc.FILLMODE_NONE);app.setCanvasResolution(pc.RESOLUTION_FIXED,960,540);app.graphicsDevice.maxPixelRatio=1;
app.scene.ambientLight=new pc.Color(.62,.66,.72);app.scene.toneMapping=pc.TONEMAP_ACES;app.scene.gammaCorrection=pc.GAMMA_SRGB;
const camera=new pc.Entity('Episode camera');camera.addComponent('camera',{clearColor:new pc.Color(.11,.14,.18),fov:65,nearClip:.025,farClip:25});app.root.addChild(camera);camera.camera.requestSceneDepthMap(true);
for(const [pos,intensity] of [[[5,4,-2],1.6],[[8,4,-7],1.2]]){const light=new pc.Entity('Room fill');light.addComponent('light',{type:'directional',intensity,castShadows:false});light.setPosition(...pos);light.lookAt(4,0,-4);app.root.addChild(light);}
const scratch=document.createElement('canvas');scratch.width=960;scratch.height=540;const ctx=scratch.getContext('2d',{willReadFrequently:true});
let episode,nav,volume,rig,room,loaded=false,advancing=false,capturing=false,busy=false,view='fixed',displayPass='rgb',policy=null,lastPackets=[],lastSaved=null;
let materialRows=[],baselines=new Map(),runtimeErrors=[],policySteps=[],actionHistory=[],batchResults=[],cancelBatch=false;
let policyKind='manual',modelRun=null;
let modelActive=false,pauseRequested=false,stopRequested=false,stepPermit=false,wakeModel=null,operatorWaiting=false;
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
app.on('update',dt=>{if(advancing&&!capturing&&episode?.pending)episode.advance(dt*Number($('speed').value),{stopAtActionEnd:true});sync();});app.start();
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
 if(!loaded)throw Error('not loaded');capturing=true;$('live-status').textContent='正在采集模型同步快照 · 实时预览短暂停留';const tick=episode.tick,packets=[];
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
  episode.recordObservation(packets);lastPackets=packets;document.documentElement.dataset.observation=JSON.stringify(packets.map(({image,...p})=>p));return packets;
 }finally{capturing=false;$('live-status').textContent='随动作更新 · 各视角标注各自时间';sync();}
}
function renderLog(){
 const names={moveTo:'移动',suppress:'模拟处置',wait:'等待复核',report:'提交结论'};
 $('log').textContent=(policy?.decisions??[]).map(d=>`${(d.tick*.05).toFixed(2)}s ${names[d.action.type]??d.action.type} ${d.action.viewpoint??d.action.conclusion??''}\n${d.reason}`).join('\n\n')||episode.events.filter(e=>e.type==='action-result').map(e=>`${e.simTime.toFixed(2)}s ${e.action}: ${e.reason}`).join('\n');$('log').scrollTop=$('log').scrollHeight;
 if(episode.done){const o=episode.outcome,labels={controlled:'完成处置与复核',normal:'正常用火，无需处置',unresolved:'证据不足，未确认',timeout:'回合超时'};$('outcome').textContent=`${o.success?'通过':'未通过'} · ${labels[o.conclusion]??o.conclusion}\n仿真用时 ${episode.time.toFixed(2)} 秒 / 资源 ${o.resourceUsed.toFixed(2)}\n${o.verified?'已取得间隔复核证据':o.normalVerified?'已取得两次固定监控证据':'当前证据不足'}`;}
}
async function act(action){const result=episode.command(action);renderLog();if(!result.ok)return result;advancing=true;try{while(episode.pending&&!episode.done)await frame();}finally{advancing=false;}sync();renderLog();return episode.lastResult;}
function reset(){
 const selected=getCase($('scenario').value);if(selected.split!=='development')throw Error('reserved case is not available in development UI');episode=new Episode(nav,selected.config,selected.seed,crypto.randomUUID());policySteps=[];actionHistory=[];
 policy=null;policyKind='manual';modelRun=null;lastPackets=[];lastSaved=null;baselines.clear();$('outcome').textContent='';$('status').textContent='场景就绪 · 可运行规则或模型闭环';$('error').textContent='';$('validation').textContent='尚未校验';sync();renderLog();
 observer.reset();
}
function verify(){const log=episode.export(),r=replay(log,nav),pass=JSON.stringify(r.state())===JSON.stringify(episode.state());const result={pass,tick:episode.tick,commands:log.commands.length,observations:log.observations.length,synchronized:log.observations.every(p=>p.tick*.05===p.simTime),robot:rig.getStatus(),volumeFrames:volume.meta.frames.length,runtimeErrors};$('validation').textContent=JSON.stringify(result,null,2);return result;}
async function save(){const log=episode.export();log.policyKind=policyKind;log.modelRun=modelRun;log.suite={version:SUITE_VERSION,caseId:$('scenario').value,split:'development'};log.policySteps=policySteps;log.decisions=policy?.decisions??[];log.validation=verify();log.assets={apartmentSha256:nav.data.sourceSha256,volumeReferenceSha256:volume.meta.pyroLook.referenceSha256,volumeGrid:volume.meta.dimensions};const response=await fetch('/api/save-run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(log)});if(!response.ok)throw Error(await response.text());lastSaved=await response.json();$('status').textContent='已保存：'+lastSaved.path;return lastSaved;}
async function baseline(){
 reset();policyKind='rule';policy=new RulePolicy();await observe();
 while(!episode.done){
  const indices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));
  if(episode.config.decisionLatency){episode.elapse(episode.config.decisionLatency);sync();await frame();if(episode.done)break;}
  const publicInput=policyInput(episode.proprioception(),lastPackets,actionHistory,{includeCues:true});
  const action=policy.decide(publicInput);if(!action)break;
  const step={tick:episode.tick,observationIndices:indices,proprioception:publicInput.proprioception,history:structuredClone(actionHistory.slice(-20)),action:structuredClone(action)};
  await act(action);step.result=structuredClone(episode.lastResult);policySteps.push(step);actionHistory.push({tick:step.tick,action:step.action,result:step.result});
  if(!episode.done)await observe();
 }
 renderLog();verify();await save();return {caseId:$('scenario').value,path:lastSaved.path,outcome:episode.outcome};
}
async function inspectInput(input){
 const r=await fetch('/api/model-inspect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
 if(!r.ok)throw Error(`输入检查 HTTP ${r.status}`);return r.json();
}
async function previewInput(){
 if(episode.done)throw Error('回合已结束；请先重置再预览新的模型输入');
 const input=policyInput(episode.proprioception(),lastPackets,actionHistory),turn=observer.begin(input,{preview:true});
 try{observer.inspect(turn,await inspectInput(input));}catch(e){observer.error(turn,e.message);throw e;}
}
function modelControls(){
 $('pause-model').disabled=!modelActive;$('pause-model').textContent=modelActive&&pauseRequested?'继续连续运行':'每步后暂停';
 $('step-model').disabled=!modelActive||!operatorWaiting;$('stop-model').disabled=!modelActive||stopRequested;
}
async function waitForOperator(){
 while(pauseRequested&&!stopRequested){
  operatorWaiting=true;observer.stage('已暂停 · 可逐步执行');modelControls();await new Promise(resolve=>{wakeModel=resolve;});wakeModel=null;operatorWaiting=false;modelControls();
  if(stepPermit){stepPermit=false;break;}
 }
}
async function modelBaseline(){
 reset();policyKind='vlm';policy={decisions:[]};
 modelActive=true;pauseRequested=false;stopRequested=false;stepPermit=false;modelControls();
 const response=await fetch('/api/model-info');if(!response.ok)throw Error('无法读取本地模型配置');
 const info=await response.json();modelRun={...info,startedAt:new Date().toISOString(),calls:[],stopReason:null,infrastructureFailure:false};
 $('model-status').textContent=`${info.model} · 仅服务端持有凭据 · 正在采集图像`;await observe();
 while(!episode.done){
  await waitForOperator();
  const indices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));
  if(episode.config.decisionLatency){episode.elapse(episode.config.decisionLatency);sync();await frame();if(episode.done)break;}
  const publicInput=policyInput(episode.proprioception(),lastPackets,actionHistory);
  let reply=null,action,source='model',turn=null;
  if(stopRequested){modelRun.stopReason='operator-stop';source='supervisor';action={type:'report',conclusion:'unresolved'};}
  else if(modelRun.calls.length>=info.maxCallsPerEpisode){modelRun.stopReason='model-call-budget';source='supervisor';action={type:'report',conclusion:'unresolved'};}
  else{
   turn=observer.begin(publicInput);observer.stage('准备模型输入');
   $('model-status').textContent=`${info.model} · 请求 ${modelRun.calls.length+1}/${info.maxCallsPerEpisode} · 仿真 t=${episode.time.toFixed(2)} s · 等待响应`;
   try{observer.inspect(turn,await inspectInput(publicInput));observer.stage('等待模型响应');const r=await fetch('/api/model-decide',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(publicInput)});if(!r.ok)throw Error(`本地模型接口 HTTP ${r.status}`);reply=await r.json();}
   catch(e){reply={ok:false,callId:null,latencyMs:null,error:e.message};}
   observer.reply(turn,reply);const {inspection,outputText,...receipt}=reply;
   modelRun.calls.push({...receipt,captureTick:lastPackets[0].tick,decisionTick:episode.tick});
   if(reply.ok)action=reply.action;
   else{modelRun.stopReason='model-call-failed';modelRun.infrastructureFailure=true;source='supervisor';action={type:'report',conclusion:'unresolved'};}
  }
  const step={tick:episode.tick,observationIndices:indices,proprioception:publicInput.proprioception,history:structuredClone(actionHistory.slice(-20)),action:structuredClone(action),source,modelCallId:reply?.callId??null};
  policy.decisions.push({tick:step.tick,action:step.action,reason:source==='model'?`模型动作 · ${reply.latencyMs} ms · ${reply.usage?.total_tokens??'未知'} tokens`:`本地停止：${modelRun.stopReason}；此结束动作来自调度器，不是模型结论`});
  if(turn)observer.executing(turn,action,source);observer.stage(source==='model'?'执行模型动作':'本地结束回合');
  await act(action);step.result=structuredClone(episode.lastResult);policySteps.push(step);actionHistory.push({tick:step.tick,action:step.action,result:step.result});
  if(turn)observer.executed(turn,step.result);
  $('model-status').textContent=`${info.model} · 已完成 ${modelRun.calls.length} 次请求 · 最近动作 ${action.type} · ${step.result?.reason??'已执行'}`;
  if(!episode.done)await observe();
 }
 modelRun.finishedAt=new Date().toISOString();$('model-status').textContent=`${info.model} · ${modelRun.calls.length} 次请求 · 网络累计 ${(modelRun.calls.reduce((s,c)=>s+(c.latencyMs??0),0)/1000).toFixed(1)} s · ${modelRun.stopReason??'回合结束'}`;
 modelActive=false;modelControls();observer.stage(modelRun.stopReason==='operator-stop'?'已按用户要求结束':'回合结束');
 renderLog();verify();await save();return {caseId:$('scenario').value,path:lastSaved.path,outcome:episode.outcome,infrastructureFailure:modelRun.infrastructureFailure};
}
async function modelBatch(){cancelBatch=false;batchResults=[];for(const c of DEVELOPMENT){if(cancelBatch)break;$('scenario').value=c.id;$('batch-status').textContent=`模型运行 ${c.id} · ${batchResults.length+1}/${DEVELOPMENT.length}`;const r=await modelBaseline();batchResults.push(r);$('batch-status').textContent=JSON.stringify(batchResults.map(r=>({id:r.caseId,...r.outcome})),null,2);if(r.infrastructureFailure)break;}document.documentElement.dataset.batch=JSON.stringify(batchResults);}
async function batch(){cancelBatch=false;batchResults=[];for(const c of DEVELOPMENT){if(cancelBatch)break;$('scenario').value=c.id;$('batch-status').textContent=`运行 ${c.id} · ${batchResults.length+1}/${DEVELOPMENT.length}`;batchResults.push(await baseline());$('batch-status').textContent=JSON.stringify(batchResults.map(r=>({id:r.caseId,...r.outcome})),null,2);}document.documentElement.dataset.batch=JSON.stringify(batchResults);}
function controls(disabled){for(const id of ['scenario','baseline','reset','capture','wait','inspect','operate','suppress','verify','save','model-run','model-batch','batch','preview-input'])$(id).disabled=disabled;$('cancel-batch').disabled=!loaded;modelControls();}
async function guarded(fn){if(busy)return;busy=true;controls(true);try{await fn();}catch(e){runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;observer.stage('运行失败');console.error(e);}finally{busy=false;modelActive=false;controls(!loaded);}}
$('pause-model').onclick=()=>{pauseRequested=!pauseRequested;stepPermit=false;modelControls();if(!pauseRequested)wakeModel?.();};
$('step-model').onclick=()=>{stepPermit=true;wakeModel?.();};
$('stop-model').onclick=()=>{stopRequested=true;cancelBatch=true;wakeModel?.();modelControls();$('model-status').textContent='将在当前请求及动作结束后保存回合；不会再发起下一次模型请求。';};
$('preview-input').onclick=()=>guarded(previewInput);
$('baseline').onclick=()=>guarded(baseline);$('reset').onclick=()=>guarded(async()=>{reset();await observe();await previewInput();});$('scenario').onchange=()=>guarded(async()=>{reset();await observe();await previewInput();});
$('batch').onclick=()=>guarded(batch);$('cancel-batch').onclick=()=>{cancelBatch=true;};
$('model-run').onclick=()=>guarded(modelBaseline);$('model-batch').onclick=()=>guarded(modelBatch);
$('capture').onclick=()=>guarded(observe);$('wait').onclick=()=>guarded(async()=>{await act({type:'wait',duration:3});await observe();});
for(const v of ['inspect','operate'])$(v).onclick=()=>guarded(async()=>{await act({type:'moveTo',viewpoint:v});await observe();});
$('suppress').onclick=()=>guarded(async()=>{await act({type:'suppress',target:episode.kitchen?'stove':'tv',duration:5});await observe();});$('verify').onclick=()=>guarded(verify);$('save').onclick=()=>guarded(save);
async function main(){
 $('scenario').innerHTML=DEVELOPMENT.map(c=>`<option value="${c.id}">${c.id} ${c.label}</option>`).join('');
 controls(true);nav=new Navigation(await fetch('/episode-data/navigation.json').then(r=>r.json()));
 room=await new Promise((resolve,reject)=>app.assets.loadFromUrl('/apartment/Qiju80_Flat_v04.glb','container',(e,a)=>e?reject(e):resolve(a.resource.instantiateRenderEntity())));app.root.addChild(room);
 for(const component of room.findComponents('render'))for(const instance of component.meshInstances)materialRows.push({instance,original:instance.material,tag:tag(component.entity)});
 for(const instance of screen.render.meshInstances)materialRows.push({instance,original:screenMaterial,tag:'other'});
 volume=await createVolume(app,'/episode-data/volume',p=>{$('status').textContent=`载入三维烟火 ${Math.round(p*100)}%`;});
 rig=new Go2MeshRig(app,app.root,new Go2VisualAssetCache(app),'official-mesh');while(rig.getStatus().phase==='loading')await frame();
 loaded=true;reset();await observe();await previewInput();controls(false);
 window.episodeDiagnostics={get state(){return episode.state()},get packets(){return lastPackets.map(({image,...p})=>p)},get events(){return episode.events},get decisions(){return policy?.decisions??[]},get saved(){return lastSaved},get ready(){return loaded&&!busy},get validation(){return $('validation').textContent},get errors(){return runtimeErrors},get materialTags(){return materialRows.reduce((a,r)=>(a[r.tag]=(a[r.tag]??0)+1,a),{})}};
}
main().catch(e=>{runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;console.error(e);});
