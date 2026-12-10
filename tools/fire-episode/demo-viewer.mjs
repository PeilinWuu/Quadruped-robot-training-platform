import {createApartmentPresentation} from './nav02-render.mjs';
import {groundHeight} from './nav02-state.mjs';
import {createNavEpisode,replayNav} from './nav-episode.mjs';
import {simulateDepthScan,viewPose} from './online-mapper.mjs';
import {exploreFromAlarm} from './nav-explorer.mjs';
import {runRuaAgentLoop} from './rua-agent-loop.mjs';
import {appendNavEvent} from './observer.mjs';
import * as pc from 'playcanvas';
// Application demo derived from V2. Frozen benchmark viewer remains unchanged.
import {Episode,Navigation,replay} from './episode-v2.mjs';
import {ThermalEpisode,replayThermal} from './episode-v3-thermal.mjs';
import {CandidateEpisode,replayCandidates} from './candidate-episode.mjs';
import {VisualEpisode,replayVisual} from './visual-episode.mjs';
import {VisualGeometry,groundVisualDirective,visualTargetRegistration} from './visual-geometry.mjs';
import {visualInput} from './visual-protocol.mjs';
import {candidateInput,rebindCandidateAction,PLAN_ACTIONS} from './candidate-protocol.mjs';
import {CandidateRulePolicy} from './candidate-policy.mjs';
import {DemoOrbit,attachOrbit} from './demo-orbit.mjs';
import {RulePolicy} from './policy-v2.mjs';
import {policyInput} from './protocol.mjs';
import {makePerceptionRecord} from './perception-adapter.mjs';
import {CASES,DEVELOPMENT,getCase,SUITE_VERSION} from './suite.mjs';
import {extendOodGeometry,getOodCase,OOD_CASES,OOD_VERSION,OodEpisode} from './ood-suite.mjs';
import {COMMANDER_LIMIT,createRgbSentinel,normalDirectiveRecovery,reviewDelegatedSuppression,RGB_SENTINEL_DEFAULTS} from './rgb-sentinel.mjs';
import {createStoveAnomaly} from './stove-anomaly.mjs';
import {createObserver} from './observer.mjs';
import {LocalTaskRuntime} from './local-task-runtime.mjs';
import {FEATURE_NAMES,actionIndex,extractPublicFeatures,extractReactiveFeatures,extractYoloFeatures,legalMask,maskAndDecodeAction,removeTemporalFeatures} from './policy-training/features.mjs';
import {demonstrate} from './policy-training/public-demonstrator.mjs';
import {selectLegalPrediction,choosePolicyReply,LOCAL_MODES,GC_MODES,TV_SLOT_ACTIONS,gcDirectiveMasksAction} from './local-policy-protocol.mjs';
import {GC_ACTIONS,GC_FEATURE_NAMES,decodeGcAction,extractGoalConditionedFeatures} from './policy-training/gc-features.mjs';
import {executeCandidatePlan,delegateHandoffAction,publicThermalNeedsRepeat,reviewCandidateReport,confirmCandidateReport,canPrefetchCandidate,legacyProposalExpired,thermalPixels,fixedRgbChanges,candidateVerificationStatus} from './candidate-executor.mjs';
import {createVolume} from './volume.mjs';
import {createSprayVolume} from './spray-volume.mjs';
import {createExtinguisherRig} from './extinguisher-rig.mjs';
import {createFireAmbience} from './cinematic-director.mjs';
import {createGasVolume} from '../../outputs/home_flat_model_v04/flame-volume.mjs';
import {Go2MeshRig} from '../../src/features/gaussian-viewer/robot/Go2MeshRig.ts';
import {Go2VisualAssetCache} from '../../src/features/gaussian-viewer/robot/Go2VisualAssetCache.ts';
import {GO2_JOINT_NAMES} from '../../src/features/gaussian-viewer/robot/go2RigDefinition.ts';
const $=id=>document.getElementById(id),canvas=$('scene');
const observer=createObserver();
const navId=new URLSearchParams(location.search).get('scene'),modern=navId==='NAV02',navScene=modern||navId==='NAV01';
let presentation,apartmentMeshes;
let apartmentStills={};
let displayFrames=0,displayInterval=0;
const robotFloor=()=>modern?groundHeight(depthGeometry,episode.robot):0;
const showcaseMode=new URLSearchParams(location.search).get('showcase')==='1';
if(showcaseMode){document.body.classList.add('showcase-mode');if($('showcase-hud'))$('showcase-hud').hidden=false;}
let scanPose=null,lastHudSubtitle='点击右上角「运行演示」，观看机器狗在无先验地图下自主走出厨房、定位并扑灭客厅沙发火情',lastHudTag='FIRE-RUA';
function setHudSubtitle(tag,text){
 lastHudTag=tag;lastHudSubtitle=text;
 if($('hud-sub-tag'))$('hud-sub-tag').textContent=tag;
 if($('hud-sub-text'))$('hud-sub-text').textContent=text;
}
if(modern)setHudSubtitle('FIRE-RUA','从卧室出发，依靠机载观测探索公寓并处置客厅火情。');
function drawOnlineMap(){
 const image=episode.nav.renderLocalMapImage(episode.robot,episode.heading);
 const node=$('nav-map');node.width=image.width;node.height=image.height;
 node.getContext('2d').putImageData(new ImageData(image.data,image.width,image.height),0,0);
 if($('hud-map')){const hctx=$('hud-map').getContext('2d');hctx.imageSmoothingEnabled=false;hctx.clearRect(0,0,160,160);hctx.drawImage(node,0,0,160,160);}
}
async function acquireView(viewName){
 const pose=viewPose(episode.robot,episode.heading,viewName,robotFloor());
 capturing=true;scanPose=pose;
 try{
  setView('robot','rgb');await settle();const rgb=pixels(),image=canvas.toDataURL('image/png');
  setView('robot','thermal');await settle();const thermal=pixels();
  const scan=simulateDepthScan({pose,depthGeometry,screenPresent:episode.screenPresent,opaqueBoxes:depthBoxes()});
  if(modern)scan.floorRange=episode.nav.floorRange;
  const node=$('nav-depth');node.width=scan.width;node.height=scan.height;
  node.getContext('2d').putImageData(new ImageData(scan.preview,scan.width,scan.height),0,0);
  const viewLabels={front:'前视图',right:'右视图',back:'后视图',left:'左视图'};
  if($('nav-depth-caption'))$('nav-depth-caption').textContent=`${viewLabels[viewName]??viewName} · t=${episode.time.toFixed(2)} s`;
  return {rgb,image,thermal,scan,width:canvas.width,height:canvas.height};
 }finally{scanPose=null;capturing=false;}
}
async function loadDataImage(src){const img=new Image();img.src=src;await img.decode();return img;}
async function packCompactNavPackets({alarm,views,tick}){
 const toJpeg=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'));return c.toDataURL('image/jpeg',.78);};
 const alarmImg=await loadDataImage(alarm.image);
 const alarmJpeg=toJpeg(512,288,ctx=>ctx.drawImage(alarmImg,0,0,512,288));
 const imgs=await Promise.all(['front','right','back','left'].map(v=>loadDataImage(views.get(v).image)));
 const quadJpeg=toJpeg(768,432,ctx=>{
  const tw=384,th=216,labels=['front','right','back','left'],pos=[[0,0],[tw,0],[0,th],[tw,th]];
  imgs.forEach((img,i)=>{
   const [x,y]=pos[i];ctx.drawImage(img,x,y,tw,th);
   ctx.fillStyle='rgba(8,12,20,.82)';ctx.fillRect(x+6,y+6,76,22);
   ctx.fillStyle='#fde047';ctx.font='bold 14px sans-serif';ctx.fillText(labels[i],x+12,y+22);
  });
  ctx.strokeStyle='#ffffff';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(tw,0);ctx.lineTo(tw,th*2);ctx.moveTo(0,th);ctx.lineTo(tw*2,th);ctx.stroke();
 });
 return [{sensorId:'fixed-rgb',tick:alarm.tick,image:alarmJpeg},{sensorId:'quad-views',tick,image:quadJpeg}];
}
async function packRuaPackets({alarm,views,tick,mode='quad'}){
 const toJpeg=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'));return c.toDataURL('image/jpeg',.78);};
 const alarmImg=await loadDataImage(alarm.image);
 const alarmJpeg=toJpeg(512,288,ctx=>ctx.drawImage(alarmImg,0,0,512,288));
 let onboardPacket;
 if(mode==='hd_front'){
  const fImg=await loadDataImage(views.get('front').image);
  onboardPacket={sensorId:'hd-front',tick,image:toJpeg(768,432,ctx=>ctx.drawImage(fImg,0,0,768,432))};
 }else{
  const imgs=await Promise.all(['front','right','back','left'].map(v=>loadDataImage(views.get(v).image)));
  const quadJpeg=toJpeg(768,432,ctx=>{
   const tw=384,th=216,labels=['front','right','back','left'],pos=[[0,0],[tw,0],[0,th],[tw,th]];
   imgs.forEach((img,i)=>{
    const [x,y]=pos[i];ctx.drawImage(img,x,y,tw,th);
    ctx.fillStyle='rgba(8,12,20,.82)';ctx.fillRect(x+6,y+6,76,22);
    ctx.fillStyle='#fde047';ctx.font='bold 14px sans-serif';ctx.fillText(labels[i],x+12,y+22);
   });
   ctx.strokeStyle='#ffffff';ctx.lineWidth=2;
   ctx.beginPath();ctx.moveTo(tw,0);ctx.lineTo(tw,th*2);ctx.moveTo(0,th);ctx.lineTo(tw*2,th);ctx.stroke();
  });
  onboardPacket={sensorId:'quad-views',tick,image:quadJpeg};
 }
 const mapNode=$('nav-map');
 const mapJpeg=toJpeg(192,192,ctx=>{
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#3e4248';ctx.fillRect(0,0,192,192);
  const d=episode?.nav?.data;
  if(d&&episode?.robot){
   const cx=(episode.robot[0]-d.lower[0])/d.cell,cz=(episode.robot[1]-d.lower[1])/d.cell;
   const half=Math.round(4.2/d.cell);
   const sx=Math.max(0,Math.min(mapNode.width-half*2,Math.round(cx-half)));
   const sy=Math.max(0,Math.min(mapNode.height-half*2,Math.round(cz-half)));
   const sw=Math.min(half*2,mapNode.width-sx),sh=Math.min(half*2,mapNode.height-sy);
   ctx.drawImage(mapNode,sx,sy,sw,sh,0,0,192,192);
  }else{
   ctx.drawImage(mapNode,0,0,192,192);
  }
 });
 return [{sensorId:'fixed-rgb',tick:alarm.tick,image:alarmJpeg},onboardPacket,{sensorId:'online-map',tick,image:mapJpeg}];
}
async function runNavExplorer(){
 const alarm=modelRun.triggerReason==='fixed-rgb-anomaly'?{sensorId:'fixed-rgb',tick:lastPackets[0].tick,image:lastPackets[0].image}:null;
 const legacyEngine=new URLSearchParams(location.search).get('navEngine')==='legacy';
 const target='visual_target_1';
 const findWork=()=>episode.candidates().candidates.find(c=>c.target===target&&c.role==='work');
 const notifyText=text=>{
  appendNavEvent($('nav-events'),episode.time,text);
  if(showcaseMode){
   if(text.includes(' · ')){const i=text.lastIndexOf(' · ');setHudSubtitle('RUA 思考',`${text.slice(0,i)}  [${text.slice(i+3)}]`);}
   else if(text.includes('写入在线地图')){setHudSubtitle('本地接管',text);}
  }
 };
 if(!legacyEngine){
  const result=await runRuaAgentLoop({
   recoverFloorFailures:modern,
   episode,alarm,acquire:acquireView,act,drawMap:drawOnlineMap,
   packPackets:packRuaPackets,
   canHandoff:()=>Boolean(findWork()),
   stopped:()=>stopRequested,
   notify:notifyText,
   decide:async input=>{
    const start=performance.now(),captureTick=episode.tick;
    modelRequestCaptureTick=captureTick;modelRequestStartedAt=start;modelRequestInFlight=true;advancing=true;
    try{
     const response=await fetch(modelApi('rua-decide'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
     const answer=await response.json();
     if(episode.tick===captureTick)episode.elapse((performance.now()-start)/1000);
     if(!response.ok)throw Error(answer.error??'RUA service failed');return answer;
    }finally{modelRequestInFlight=false;if(!episode.pending)advancing=false;sync();}
   },
   engageLocalSuppression:async()=>{
    modelRun.goalTarget=target;modelRun.commanderDirective='delegate_suppress';
    refreshCandidates();
    const work=findWork();
    if(!work)return {done:false,reason:'fire-mapped-need-closer-approach'};
    const arrived=await supervisedAction({type:'moveTo',viewpoint:work.id},'online-map-work-pose');
    if(!arrived.ok)return {done:false,reason:'work-pose-blocked'};
    await observe();
    const review=reviewDelegatedSuppression({latestFrame:publicFrames.at(-1),target,fixedEvidenceTarget:target,commanderCalls:2});
    if(review.kind!=='proceed')return {done:false,reason:review.stopReason??review.reason};
    return {done:true};
   },
  });
  modelRun.navigation=result;modelRun.cloudCallCount=result.calls.length;
  if(!result.handoff){modelRun.stopReason=result.reason;return false;}
  return true;
 }
 const legacyPack=new URLSearchParams(location.search).get('navPack')==='legacy';
 const allCalls=[];let initialHistory=[],lastResult=null;
 while(allCalls.length<8&&!episode.done&&!stopRequested){
  const result=await exploreFromAlarm({episode,alarm,acquire:acquireView,act,drawMap:drawOnlineMap,
   packPackets:legacyPack?undefined:packCompactNavPackets,
   canHandoff:()=>Boolean(findWork()),
   maxCalls:8-allCalls.length,initialHistory,
   stopped:()=>stopRequested,notify:notifyText,
   decide:async input=>{
    const start=performance.now(),captureTick=episode.tick;
    modelRequestCaptureTick=captureTick;modelRequestStartedAt=start;modelRequestInFlight=true;advancing=true;
    try{
     const response=await fetch(modelApi('nav-decide'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
     const answer=await response.json();
     if(episode.tick===captureTick)episode.elapse((performance.now()-start)/1000);
     if(!response.ok)throw Error(answer.error??'navigation service failed');return answer;
    }finally{modelRequestInFlight=false;if(!episode.pending)advancing=false;sync();}
   }});
  allCalls.push(...result.calls);lastResult={...result,calls:allCalls};
  modelRun.navigation=lastResult;modelRun.cloudCallCount=allCalls.length;
  if(!result.handoff){modelRun.stopReason=result.reason;return false;}
  modelRun.goalTarget=target;modelRun.commanderDirective='delegate_suppress';
  refreshCandidates();
  const work=findWork();
  if(!work){initialHistory=[{receipt:'fire-mapped-need-closer-approach'}];continue;}
  const arrived=await supervisedAction({type:'moveTo',viewpoint:work.id},'online-map-work-pose');
  if(!arrived.ok){
   appendNavEvent($('nav-events'),episode.time,'work-pose-blocked');
   initialHistory=[{receipt:'work-pose-blocked'}];continue;
  }
  await observe();
  const review=reviewDelegatedSuppression({latestFrame:publicFrames.at(-1),target,fixedEvidenceTarget:target,commanderCalls:2});
  if(review.kind!=='proceed'){modelRun.stopReason=review.stopReason??review.reason;return false;}
  return true;
 }
 modelRun.stopReason=lastResult?.reason??'navigation-budget';
 return false;
}
const visualRgbReferences=new Map();
const orbit=new DemoOrbit();let scenePaused=false,scriptActive=false,scriptStop=false,serviceAvailable=false,exportUrl=null;
let followState=null;
attachOrbit($('live-spectator'),orbit);
function resetShowcaseOrbit(){
 followState=null;
 if(modern){
  orbit.setPose([-1.04444444,1.98,2.1625],[-3.75025654,.35,2.93220177]);
  return;
 }
 if(episode?.ood?.scene==='living-room-showcase'){
  orbit.setPose([5.2,2.15,-4.0],[5.15,.65,-2.15]);
  return;
 }
 orbit.reset(episode?.kitchen);
}
if($('hud-run'))$('hud-run').onclick=()=>$('model-run').click();
if($('hud-reset-view'))$('hud-reset-view').onclick=resetShowcaseOrbit;
if($('hud-reset'))$('hud-reset').onclick=()=>$('reset').click();
if($('hud-scene')){
 $('hud-scene').value=navScene?navId:'DEMO01';
 $('hud-scene').onchange=()=>{const v=$('hud-scene').value;location.assign(`${location.pathname}?${v!=='DEMO01'?'scene='+v+'&':''}showcase=1`);};
}
$('orbit-reset').onclick=resetShowcaseOrbit;
$('orbit-robot').onclick=()=>{if(episode)orbit.focus([episode.robot[0],.5,episode.robot[1]]);};
$('pause-scene').onclick=()=>{scenePaused=!scenePaused;$('pause-scene').textContent=scenePaused?'继续仿真':'暂停仿真';};
$('stop-script').onclick=()=>{scriptStop=true;scenePaused=false;$('pause-scene').textContent='暂停仿真';};
const app=new pc.Application(canvas,{graphicsDeviceOptions:{antialias:true,alpha:false,preserveDrawingBuffer:true}});
app.setCanvasFillMode(pc.FILLMODE_NONE);app.setCanvasResolution(pc.RESOLUTION_FIXED,960,540);app.graphicsDevice.maxPixelRatio=1;
app.scene.ambientLight=new pc.Color(.62,.66,.72);app.scene.toneMapping=pc.TONEMAP_ACES;app.scene.gammaCorrection=pc.GAMMA_SRGB;
const camera=new pc.Entity('Episode camera');camera.addComponent('camera',{clearColor:new pc.Color(.11,.14,.18),fov:65,nearClip:.025,farClip:25});app.root.addChild(camera);camera.camera.requestSceneDepthMap(true);
const spectatorCamera=new pc.Entity('Presentation-only orbit camera');spectatorCamera.addComponent('camera',{clearColor:new pc.Color(.11,.14,.18),fov:65,nearClip:.025,farClip:25});app.root.addChild(spectatorCamera);spectatorCamera.camera.requestSceneDepthMap(true);spectatorCamera.enabled=false;
for(const [pos,intensity] of [[[5,4,-2],1.6],[[8,4,-7],1.2]]){const light=new pc.Entity('Room fill');light.addComponent('light',{type:'directional',intensity,castShadows:false});light.setPosition(...pos);light.lookAt(4,0,-4);app.root.addChild(light);}
const scratch=document.createElement('canvas');scratch.width=960;scratch.height=540;const ctx=scratch.getContext('2d',{willReadFrequently:true});
let candidateGeometry,candidateCatalog=null,candidateMarkers=[],selectedCandidate=null;
let candidateGroup=$('candidate-group').value,comparison=null,publicFrames=[],fixedBaseline=null,previousFixedRgb=null,fixedRgbReference=null,referenceScreenPresent=null,initialTarget=null,conflictVersion=0;
let depthGeometry,visualSelection=null,visualSelectionPackets=[],visualCanvasRevision=0;
const isVisual=()=>episode instanceof VisualEpisode;
const candidateRoot=new pc.Entity('Display-only candidates');app.root.addChild(candidateRoot);
let episode,nav,volume,rig,room,loaded=false,advancing=false,capturing=false,busy=false,view='spectator',displayPass='rgb',policy=null,lastPackets=[],surveyViews=[],lastSaved=null;
let standardVolume,showcaseVolume,showcaseSpray,extinguisher;
let materialRows=[],baselines=new Map(),runtimeErrors=[],policySteps=[],actionHistory=[],batchResults=[],cancelBatch=false;
let localPerceptionAvailable=false,localPolicyInfo=null,localPerceptionRuns=[];
let localReviewPackets=new Map();
let policyKind='manual',modelRun=null,taskRuntime=null,cancelRequested=false,localFeatureSequence=[],rgbSentinel=null;
let modelActive=false,pauseRequested=false,stopRequested=false,stepPermit=false,wakeModel=null,operatorWaiting=false;
let modelRequestInFlight=false,modelRequestCaptureTick=null,modelRequestStartedAt=0;
const showcaseViews=['spectator','follow'];
const liveViews=['spectator','follow','fixed','spectator','follow','robot','spectator','follow','thermal'],liveContexts=Object.fromEntries([...new Set(liveViews)].map(v=>[v,$('live-'+v).getContext('2d')]));
let liveIndex=0;
window.addEventListener('error',e=>{runtimeErrors.push(String(e.message));$('error').textContent=runtimeErrors.join('\n');});
const rawVertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;void main(){gl_Position=matrix_viewProjection*matrix_model*vec4(aPosition,1.);}`;
const rawFragment=`precision highp float;uniform vec3 uColor;void main(){gl_FragColor=vec4(uColor,1.);}`;
function flat(name,color){const mat=new pc.ShaderMaterial({uniqueName:name,attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:rawVertex,fragmentGLSL:rawFragment});mat.setParameter('uColor',color);mat.cull=pc.CULLFACE_NONE;return mat;}
const cold=flat('episode-cold',[.08,.0064,.276]),hotTv=flat('episode-tv',[1,1,0]),hotStove=flat('episode-stove',[1,1,0]),hotTable=flat('episode-table',[1,1,0]);
const masks={other:flat('episode-mask-other',[0,0,0]),tv:flat('episode-mask-tv',[1,0,0]),stove:flat('episode-mask-stove',[0,0,1]),table:flat('episode-mask-table',[0,1,0])};
const thermalMaterials={tv:hotTv,stove:hotStove,table:hotTable};
function surfaceProp(name,color,position,scale,surfaceTag){
 const material=new pc.StandardMaterial();
 material.diffuse=new pc.Color(...color);
 material.update();
 const entity=new pc.Entity(name);
 entity.addComponent('render',{type:'box',material});
 entity.setPosition(...position);
 entity.setLocalScale(...scale);
 entity.enabled=false;
 app.root.addChild(entity);
 for(const instance of entity.render.meshInstances) materialRows.push({instance,original:material,tag:surfaceTag});
 return entity;
}
const warmPanel=surfaceProp('Warm display panel',[.39,.25,.19],[4.43,1,-4.36],[.09,.45,.72],'tv');
const sideTable=surfaceProp('Side table',[.36,.24,.15],[5.3,.84,-3.1],[.35,.22,.39],'table');
// Render the thermal/mask footprint on existing sofa triangles, never an RGB prop.
const sofaVertex=`attribute vec3 aPosition;uniform mat4 matrix_model;uniform mat4 matrix_viewProjection;varying vec3 vWorld;
void main(){vec4 p=matrix_model*vec4(aPosition,1.);vWorld=p.xyz;gl_Position=matrix_viewProjection*p;}`;
const sofaFragment=`precision highp float;varying vec3 vWorld;uniform vec3 uAnchor;uniform vec3 uColor;uniform float uMask;
void main(){vec3 p=(vWorld-uAnchor)/vec3(.48,.48,.36);float region=1.-step(1.,dot(p,p));
gl_FragColor=vec4(mix(mix(vec3(.08,.0064,.276),vec3(0.),uMask),uColor,region),1.);}`;
function sofaPass(name,mask){
 const m=new pc.ShaderMaterial({uniqueName:name,attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:sofaVertex,fragmentGLSL:sofaFragment});
 m.cull=pc.CULLFACE_NONE;m.setParameter('uAnchor',getOodCase(modern?'NAV02':'DEMO01').config.ood.sourcePosition);
 m.setParameter('uMask',mask?1:0);m.setParameter('uColor',mask?[0,1,0]:[.08,.0064,.276]);return m;
}
const sofaThermal=sofaPass('showcase-sofa-thermal',false),sofaMask=sofaPass('showcase-sofa-mask',true);
async function ensureSceneAssets(){
 if(!navScene&&$('scenario').value!=='DEMO01'||showcaseVolume)return;
 const base=modern?'/nav02-assets/fire_volume':'/fire-showcase-data/fire_volume';
 const manifest=await fetch(base+'/metadata.json');
 if(!manifest.ok)throw Error('DEMO01 尚未烘焙：请运行 showcase/bake_demo_fire.py 与 bake_demo_spray.py');
 const meta=await manifest.json(),expected=getOodCase(modern?'NAV02':'DEMO01').config.ood.sourcePosition;
 if(JSON.stringify(meta.sourcePosition)!==JSON.stringify(expected))throw Error('DEMO01 fire cache/location mismatch');
 const spray=await createSprayVolume(app,'/fire-showcase-data/spray_volume');
 const fire=await createVolume(app,base,p=>{$('status').textContent=`载入客厅 Pyro ${Math.round(p*100)}%`;});
 showcaseSpray=spray;showcaseVolume=fire;extinguisher=createExtinguisherRig(rig.robotRoot,spray,{app,baseUrl:'/fire-showcase-equipment'});
 await extinguisher.loadPayload();
}
function depthBoxes(){
 const xyz=v=>[v.x,v.y,v.z];
 // Match rendered opaque props. These
 // bounds describe geometry only, without heat, fire labels or source anchors.
 return [sideTable].filter(entity=>entity.enabled).map(entity=>{
  const bounds=entity.render.meshInstances[0].aabb;
  return {min:xyz(bounds.getMin()),max:xyz(bounds.getMax())};
 });
}
const oodCase=()=>navScene||OOD_CASES.includes($('scenario').value);
const viewSource=()=>episode instanceof OodEpisode?episode.sourceFields():episode.fields();
const fixedEvidenceTarget=()=>episode instanceof OodEpisode?modelRun?.goalTarget??initialTarget:initialTarget;
const gas=[[9.11,.959,-6.597],[9.11,.959,-7.003]].map((c,i)=>createGasVolume(app,c,i));
const fireAmbience=createFireAmbience(app);
const anomaly=createStoveAnomaly(app);
const screen=new pc.Entity('Temporary overhead occluder');const screenMaterial=new pc.StandardMaterial();screenMaterial.diffuse=new pc.Color(.28,.31,.34);screenMaterial.update();screen.addComponent('render',{type:'box',material:screenMaterial});screen.setPosition(5.50,1.52,-4.03);screen.setLocalScale(.12,1.65,.85);screen.enabled=false;app.root.addChild(screen);
function tag(node){for(let n=node;n;n=n.parent){if(n.name.startsWith('F_appliance_tv'))return 'tv';if(n.name==='F_appliance_hob'||n.name.startsWith('STOVE_'))return 'stove';}return 'other';}
function followPose(){
 const [x,z]=episode.robot,y=robotFloor(),now=performance.now()/1000;
 const targetYaw=gaitState.yaw??episode.heading;
 if(!followState){
  const dx=Math.cos(targetYaw),dz=-Math.sin(targetYaw);
  followState={yaw:targetYaw,range:1.55,time:now,position:[x-1.55*dx,y+.82,z-1.55*dz],target:[x+.72*dx,y+.46,z+.72*dz]};
  return {position:[...followState.position],target:[...followState.target]};
 }
 const dt=Math.max(.001,Math.min(.05,now-followState.time));followState.time=now;
 const dyaw=Math.atan2(Math.sin(targetYaw-followState.yaw),Math.cos(targetYaw-followState.yaw));
 followState.yaw=Math.atan2(Math.sin(followState.yaw+dyaw*(1-Math.exp(-3.2*dt))),Math.cos(followState.yaw+dyaw*(1-Math.exp(-3.2*dt))));
 const dx=Math.cos(followState.yaw),dz=-Math.sin(followState.yaw);
 const focus=[x,y+.48,z],idealBack=1.65,idealHeight=.76;
 const delta=[-idealBack*dx,idealHeight,-idealBack*dz],length=Math.hypot(...delta);
 const dir=delta.map(v=>v/length);
 let safeRange=length;
 if(depthGeometry){
  for(const s of [-.14,0,.14]){
   const hit=depthGeometry.raycast([x-s*dz,focus[1],z+s*dx],dir,{near:.04,far:length+.18});
   if(hit)safeRange=Math.min(safeRange,Math.max(.45,hit.distance-.18));
  }
 }
 const rangeRate=safeRange<followState.range?10:2.4;
 followState.range+=(safeRange-followState.range)*(1-Math.exp(-rangeRate*dt));
 const desiredPos=focus.map((v,i)=>v+followState.range*dir[i]);
 const desiredTarget=[x+.72*dx,y+.46,z+.72*dz];
 const posAlpha=1-Math.exp(-6.5*dt),tgtAlpha=1-Math.exp(-9*dt);
 for(let i=0;i<3;i++){
  followState.position[i]+=(desiredPos[i]-followState.position[i])*posAlpha;
  followState.target[i]+=(desiredTarget[i]-followState.target[i])*tgtAlpha;
 }
 return {position:[...followState.position],target:[...followState.target]};
}
function poseFor(kind){
 if(kind==='spectator')return orbit.pose();
 if(kind==='follow')return followPose();
 if(kind==='fixed'&&modern)return {position:[-1.04444444,1.98,2.1625],target:[-3.75025654,.21720629,2.93220177]};
 const kitchen=episode.kitchen;
 if(kind==='fixed')return episode.ood?.scene==='living-room-showcase'?{position:[5.2,2.25,-4.0],target:[5.0,.8,-2.1]}:
  episode instanceof OodEpisode?{position:[6.85,2.25,-2.8],target:[4.85,1,-3.85]}:
  kitchen?{position:[7.9,2.2,-5.6],target:[9.1,.96,-6.8]}:{position:[6.65,2.25,-3.3],target:[4.6,.95,-3.9]};
 if(navScene&&(scanPose||!episode.visualTargetRegistration))return scanPose??viewPose(episode.robot,episode.heading,'front',robotFloor());
 const [x,z]=episode.robot;if(isVisual())return {position:[x,.50+robotFloor(),z],target:episode.lookAt};if(episode instanceof CandidateEpisode)return {position:[x,.50+robotFloor(),z],target:episode.geometry.targets[episode.cameraTarget].position};return {position:[x,.50+robotFloor(),z],target:kitchen?[9.11,1,-6.8]:[4.25,1.35,-4.43]};
}
function setView(kind,pass='rgb'){
 const isDisplay=kind==='spectator'||kind==='follow';
 if(modern){
  const width=isDisplay?1280:960;
  if(app.graphicsDevice.width!==width)app.setCanvasResolution(pc.RESOLUTION_FIXED,width,width*9/16);
 }
 candidateRoot.enabled=kind==='spectator'&&$('show-candidates').checked;
 displayPass=pass;const p=poseFor(kind),activeCamera=isDisplay?spectatorCamera:camera;camera.enabled=!isDisplay;spectatorCamera.enabled=isDisplay;activeCamera.setPosition(...p.position);activeCamera.lookAt(...p.target);activeCamera.camera.clearColor=pass==='rgb'?new pc.Color(.11,.14,.18):new pc.Color(0,0,0);
 rig.robotRoot.enabled=(kind==='fixed'||isDisplay)&&pass==='rgb';
 extinguisher?.setVisible((kind==='fixed'||isDisplay)&&pass==='rgb',isDisplay);
 presentation?.setVisible(isDisplay?'spectator':kind,pass);
 fireAmbience.setVisible(isDisplay&&pass==='rgb');
 volume?.setSpectatorPass?.(isDisplay&&pass==='rgb');
 for(const row of materialRows)row.instance.material=pass==='rgb'?row.original:
  (row.sofa&&episode.ood?.scene==='living-room-showcase'||row.apartmentCushion)?(pass==='mask'?sofaMask:sofaThermal):
  pass==='mask'?masks[row.tag]:thermalMaterials[row.tag]??cold;
 const source=viewSource();volume.entity.enabled=pass==='rgb'&&(source.flame>1e-4||source.smoke>1e-4);
 for(const g of gas)g.entity.enabled=pass==='rgb'&&episode.fields().burner>0;
 anomaly.entity.enabled=pass==='rgb'&&episode.fields().stoveFlame>0;
 return p;
}
const GO2_HOME=[0,.72,-1.45];
let gaitState={x:null,z:null,yaw:null,phase:0,blend:0,simTime:0,wallTime:0};
function resetGaitState(){gaitState={x:null,z:null,yaw:null,phase:0,blend:0,simTime:0,wallTime:0};}
function updateGo2Gait(s){
 const [x,z]=s.robot,targetYaw=s.heading,now=performance.now()/1000;
 if(gaitState.x===null||s.simTime<gaitState.simTime){
  gaitState={x,z,yaw:targetYaw,phase:0,blend:0,simTime:s.simTime,wallTime:now};
 }
 const simDt=Math.max(0,Math.min(.1,s.simTime-gaitState.simTime));
 const wallDt=scenePaused||capturing?0:Math.max(0,Math.min(.033,now-gaitState.wallTime));
 const animDt=wallDt;
 const dist=Math.hypot(x-gaitState.x,z-gaitState.z);
 const dyaw=Math.atan2(Math.sin(targetYaw-gaitState.yaw),Math.cos(targetYaw-gaitState.yaw));
 const smoothStep=dyaw*Math.min(1,animDt*6.5);
 const maxYawStep=animDt*2.1;
 const yawStep=Math.abs(smoothStep)<=maxYawStep?smoothStep:Math.sign(smoothStep)*maxYawStep;
 gaitState.yaw=Math.atan2(Math.sin(gaitState.yaw+yawStep),Math.cos(gaitState.yaw+yawStep));
 const walkingTask=['moveTo','nav-checkpoint','nav-turn'].includes(s.pending?.type);
 const turning=Math.abs(dyaw)>.05,moving=walkingTask||dist>5e-4||turning;
 gaitState.blend+=((moving?1:0)-gaitState.blend)*Math.min(1,animDt*8);
 if(moving&&animDt>0){
  const speed=simDt>1e-4?Math.min(1.2,dist/simDt):0;
  const freq=Math.max(1.75,speed*2.8+Math.abs(yawStep)/animDt*.45);
  gaitState.phase=(gaitState.phase+animDt*Math.min(3.0,freq)*Math.PI*2)%(Math.PI*2);
 }else if(gaitState.blend<.02){gaitState.phase=0;}
 gaitState.x=x;gaitState.z=z;gaitState.simTime=s.simTime;gaitState.wallTime=now;
 const b=gaitState.blend,phase=gaitState.phase,turnSign=Math.max(-1,Math.min(1,dyaw*2.5));
 const bob=.011*b*Math.abs(Math.sin(phase)),roll=1.8*b*Math.sin(phase),pitch=1.2*b*Math.cos(phase*2);
 const q=new pc.Quat().setFromEulerAngles(pitch,gaitState.yaw*180/Math.PI,roll);
 const joints=GO2_JOINT_NAMES.map((name,index)=>{
  const leg=Math.floor(index/3),joint=index%3;
  const p=(leg===0||leg===3)?phase:phase+Math.PI;
  const sv=Math.sin(p);
  if(joint===0)return {name,position:GO2_HOME[0]+b*.035*Math.cos(p)};
  if(joint===1)return {name,position:GO2_HOME[1]+b*(.20*sv-.08*turnSign*(leg<2?1:-1))};
  return {name,position:GO2_HOME[2]+b*(-.32*Math.max(0,sv)+.09*Math.min(0,sv))};
 });
 return {rootPosition:[x,robotFloor()+.30+bob,z],rootOrientation:[q.x,q.y,q.z,q.w],joints};
}
function sync(){
 if(!loaded)return;const s=episode.state(),f=s.fields;
 const activeField=f.oodSource??f;
 presentation?.update(activeField,s.simTime);
 volume.update(activeField);for(const g of gas)g.update(s.simTime,{level:f.burner,spread:1});anomaly.update(s.simTime,f.stoveFlame);
 fireAmbience.update({apartment:modern,enabled:modern||episode?.ood?.scene==='living-room-showcase',anchor:episode?.ood?.sourcePosition,flame:activeField.flame??0,smoke:activeField.smoke??0,simTime:s.simTime});
 screen.enabled=s.simTime<episode.config.occlusionUntil;
 const pixelsNode=room.findByName('F_appliance_tv_pixels');if(pixelsNode)pixelsNode.enabled=episode.kitchen||s.simTime<44/24;
 for(const [key,heat] of Object.entries({tv:f.heat,stove:f.stoveHeat,table:f.targetHeat?.table??f.targetHeat?.visual_target_1??0})){
  const h=.08+.92*heat;thermalMaterials[key].setParameter('uColor',[h,h*h,.3*(1-h)]);
  if(key==='table')sofaThermal.setParameter('uColor',[h,h*h,.3*(1-h)]);
 }
 const gait=updateGo2Gait(s);
 rig.applyPose({sequence:s.tick,simulationTime:s.simTime,wallTime:0,...gait});
 if(s.done)extinguisher?.reset();
 else extinguisher?.update({active:s.pending?.type==='suppress',robotPose:{robot:s.robot,heading:s.heading},
  targetPosition:episode.geometry?.targets[s.pending?.target]?.position,simTime:s.simTime,
  doseProgress:s.pending?.type==='suppress'?s.pending.used/s.pending.duration:0});
 if(!capturing)setView(view==='thermal'?'robot':view,view==='thermal'?'thermal':'rgb');else{volume.entity.enabled=displayPass==='rgb'&&volume.entity.enabled;anomaly.entity.enabled=displayPass==='rgb'&&anomaly.entity.enabled;gas.forEach(g=>{g.entity.enabled=displayPass==='rgb'&&g.entity.enabled;});}
 $('time').textContent=`t = ${s.simTime.toFixed(2)} s · tick ${s.tick}`;$('resource').textContent=`资源 ${s.resources.toFixed(1)}`;$('pose').textContent=`(${s.robot.map(v=>v.toFixed(2)).join(', ')}) m`;$('phase').textContent=s.done?s.outcome.conclusion:s.pending?.type??'等待观察';
 if(showcaseMode){
  const phaseLabel=s.done?(s.outcome?.success?'✅ 火情受控 · 复核通过':'⚠️ 回合结束'):s.pending?.type==='suppress'?'💨 连续喷射压制火情':s.pending?.type==='moveTo'||s.pending?.type==='nav-checkpoint'?'🐕 跨房间奔赴火场':modelRequestInFlight?'🧠 MLLM 语义决策中':(activeField.flame>.1?'🔥 固定监控哨兵监测':'🛡️ 待机巡检');
  if($('hud-phase'))$('hud-phase').textContent=phaseLabel;
  if($('hud-time'))$('hud-time').textContent=`t = ${s.simTime.toFixed(2)} s`;
  if($('hud-resource'))$('hud-resource').textContent=`资源 ${s.resources.toFixed(1)}`;
  if($('hud-pip'))$('hud-pip').hidden=!navScene;
  if($('hud-run'))$('hud-run').disabled=$('model-run').disabled;
  if(s.done&&s.outcome?.success)setHudSubtitle('CONTROLLED',`火情已扑灭并通过公开热像间隔复核 · 总耗时 ${s.simTime.toFixed(2)} s · 误用资源 ${s.outcome.misappliedResource.toFixed(1)}`);
 }
}
app.on('update',dt=>{
 if(modern&&modelActive&&!capturing&&view==='spectator'){displayFrames++;displayInterval+=dt;}
 if(!collecting&&comparison?.delaySeconds==null&&advancing&&!scenePaused&&!capturing&&episode&&!episode.done)episode.advance(dt*Number($('speed').value),{stopAtActionEnd:!modelRequestInFlight});
 sync();
 if(modelRequestInFlight&&episode){
  const wall=((performance.now()-modelRequestStartedAt)/1000).toFixed(1),sim=Math.max(0,(episode.tick-modelRequestCaptureTick)*.05).toFixed(2);
  $('model-status').textContent=`${modelRun?.model??'MLLM'} · 网络等待 ${wall}s · 仿真继续 t=${episode.time.toFixed(2)}s（本次推进 ${sim}s）`;
 }
});app.start();
app.on('frameend',()=>{
 if(!loaded||capturing)return;
 const isDisplay=view==='spectator'||view==='follow';
 const available=isDisplay||episode.sensorAvailable(view==='thermal'?'robot-thermal':view==='fixed'?'fixed-rgb':'robot-rgb'),context=liveContexts[view];
 if(available){context.drawImage(canvas,0,0,context.canvas.width,context.canvas.height);if(view==='spectator'&&candidateRoot.enabled)drawCandidateLabels(context);}else{context.fillStyle='#080d15';context.fillRect(0,0,960,540);context.fillStyle='#b5c5d6';context.font='24px sans-serif';context.fillText('传感器缺帧 · 无当前图像',300,270);}
 if(modern&&modelRun&&isDisplay&&spectatorCamera.enabled){
  let key;
  const distance=Math.hypot(...episode.robot.map((n,i)=>n-episode.startPosition[i]));
  if(view==='spectator'&&episode.done&&episode.outcome?.conclusion==='controlled')key='after_char';
  else if(view==='spectator'&&episode.pending?.type==='suppress'&&episode.pending.used>.3)key='suppress_hero';
  else if(view==='follow'&&episode.pending?.type==='moveTo'&&distance>5&&!episode.visualTargetRegistration)key='corridor_nav';
  else if(view==='spectator'&&episode.time>=16&&!episode.pending&&!episode.done&&!episode.visualTargetRegistration)key='fire_spread';
  if(key&&!apartmentStills[key])apartmentStills[key]={tick:episode.tick,image:canvas.toDataURL('image/png')};
 }
 const caption=$('live-'+view+'-caption');
 if(caption)caption.textContent=`${available?'实时预览':'传感器缺帧'} · t=${episode.time.toFixed(2)} s · tick ${episode.tick}${view==='thermal'?' · 相对表面热状态':''}`;
 const activeViews=showcaseMode?showcaseViews:liveViews;
 view=activeViews[++liveIndex%activeViews.length];
});
const frame=()=>new Promise(resolve=>app.once('frameend',resolve));
async function settle(){await frame();await frame();}
function pixels(){ctx.drawImage(canvas,0,0,960,540);return ctx.getImageData(0,0,960,540).data;}
function cueFrom(image,mask,baseline,thermal){
 const result={};
 const rows=[['tv',0],['stove',2]];
 if(sideTable.enabled&&episode.geometry.targets.table)rows.push(['table',1]);
 if((sideTable.enabled||modern||episode.ood?.scene==='living-room-showcase')&&episode.visualTargetRegistration)rows.push(['visual_target_1',1]);
 for(const [id,ch] of rows){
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
 const candidateSignals=episode instanceof CandidateEpisode&&!isVisual()&&(candidateGroup!=='A'||comparison?.delaySeconds!=null);
 let thermalSignal=null,rgb=null;
 try{
  sync();
  for(const sensorId of ['fixed-rgb','robot-rgb','robot-thermal']){
   if(!episode.sensorAvailable(sensorId)){const packet={episodeId:episode.id,tick,simTime:episode.time,sensorId,capturedAt:new Date().toISOString(),valid:false,unavailableReason:'sensor-unavailable',image:null,cues:{}};packets.push(packet);continue;}
   const kind=sensorId==='fixed-rgb'?'fixed':'robot',thermal=sensorId==='robot-thermal',pose=setView(kind,thermal?'thermal':'rgb');await settle();
   const data=pixels(),image=canvas.toDataURL('image/png'),key=sensorId+JSON.stringify(pose.position);
   if(tick===0&&!thermal)visualRgbReferences.set(sensorId,{pose:JSON.stringify(pose),pixels:data});
   setView(kind,'mask');await settle();const mask=pixels();
   const cues=cueFrom(data,mask,baselines.get(key),thermal);if(!baselines.has(key))baselines.set(key,new Uint8ClampedArray(data));
   if(episode.tick!==tick)throw Error('world advanced during synchronized capture');
   const packet={episodeId:episode.id,tick,simTime:episode.time,sensorId,capturedAt:new Date().toISOString(),valid:true,width:960,height:540,pose,fov:65,near:.025,far:25,projectionMatrix:Array.from(camera.camera.projectionMatrix.data),viewMatrix:Array.from(camera.camera.viewMatrix.data),image,cues,
    model:thermal?'geometry-surface-relative-heat-v1':'playcanvas-rgb-v1',perception:'handwritten pixel/change statistics in static mapped-object regions; no learned detector'};
   packets.push(packet);
   if(candidateSignals&&sensorId==='fixed-rgb'){
    fixedBaseline??=new Uint8ClampedArray(data);
    if(tick===0&&referenceScreenPresent===null)referenceScreenPresent=candidateCatalog.screenPresent;
    if(candidateGroup==='C'&&tick===0)fixedRgbReference??={...packet,screenPresent:referenceScreenPresent};
    const baselineChanges=fixedRgbChanges(data,fixedBaseline),interval=previousFixedRgb?fixedRgbChanges(data,previousFixedRgb):null;
    rgb={...baselineChanges,warmChangeDelta:publicFrames.length?Math.abs(baselineChanges.warmChangePixels-(publicFrames.at(-1).rgb?.warmChangePixels??baselineChanges.warmChangePixels)):0,
     intervalWarmChangePixels:interval?.warmChangePixels??null,intervalBlueChangePixels:interval?.blueChangePixels??null};
    if(rgbSentinel){
     const trigger=rgbSentinel.observe({tick,screenPresent:candidateCatalog.screenPresent,warmChangePixels:rgb.warmChangePixels});
     if(trigger&&modelRun){modelRun.sentinelTrigger??=trigger;modelRun.triggerReason??=trigger.reason;modelRun.triggerSimTime??=trigger.triggerSimTime;}
    }
    previousFixedRgb=new Uint8ClampedArray(data);
   }
   if(candidateSignals&&sensorId==='robot-thermal')thermalSignal=thermalPixels(data);
  }
  episode.recordObservation(packets);lastPackets=packets;refreshCandidates();
  if(candidateSignals){
   const p=episode.proprioception(),target=p.cameraTarget;
   initialTarget??=target;
   const snapshot={tick,valid:packets.every(packet=>packet.valid),robot:p.robot,target,
    screenPresent:candidateCatalog.screenPresent,referenceScreenPresent,
    visibility:candidateCatalog.targets.find(row=>row.id===target)?.currentGeometricVisibility??0,rgb,thermal:thermalSignal};
   if(publicFrames.at(-1)?.tick===tick)publicFrames.pop();
   publicFrames.push(snapshot);
  }
  document.documentElement.dataset.observation=JSON.stringify(packets.map(({image,...p})=>p));return packets;
 }finally{capturing=false;$('live-status').textContent='随动作更新 · 各视角标注各自时间';sync();}
}
async function runLocalPerception(){
 if(!lastPackets.length||lastPackets.some(p=>p.tick!==episode.tick))throw Error('请先采集当前时刻的同步快照');
 const episodeId=episode.id,observationId=`${episode.id}:${episode.tick}`,rgb=lastPackets.filter(p=>['fixed-rgb','robot-rgb'].includes(p.sensorId));
 if(localPerceptionRuns.some(run=>run.observationId===observationId))throw Error('当前快照已有本地推理记录；如需重新推理，请先采集新快照');
 if(rgb.length!==2||rgb.some(p=>!p.valid||!p.image))throw Error('固定 RGB 或机载 RGB 缺帧；本次不生成不完整感知记录');
 const records=[];
 for(const packet of rgb){
  $('local-perception-result').textContent=`正在运行本地分割模型：${packet.sensorId} · tick ${packet.tick}`;
  const response=await fetch('/fire-demo-api/local-perception',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({episodeId,observationId,captureTick:packet.tick,simTime:packet.simTime,sensorId:packet.sensorId,image:packet.image})});
  const result=await response.json();if(!response.ok)throw Error(result.error??`本地感知失败（HTTP ${response.status}）`);
  records.push(makePerceptionRecord({...result,result}));
 }
 const thermal=lastPackets.find(p=>p.sensorId==='robot-thermal');
 const run={schema:'local-perception-run-v1',episodeId,observationId,captureTick:episode.tick,simTime:episode.time,
  source:'actual-local-model-inference',records,thermalEvidence:thermal?.valid?{sensorId:'robot-thermal',tick:thermal.tick,
   simTime:thermal.simTime,model:thermal.model,perception:thermal.perception,cues:structuredClone(thermal.cues),
   interpretation:'仿真相对表面热状态及现有几何区域统计；未由学习模型推断，非摄氏度。'}:{sensorId:'robot-thermal',valid:false},
  policyAction:null,execution:null,trainingLabel:null};
 localPerceptionRuns.push(run);$('local-perception-result').textContent=JSON.stringify(run,null,2);
 localReviewPackets=new Map(rgb.map(packet=>[packet.sensorId,packet]));
 run.humanEvidenceReview={schema:'human-evidence-review-v1',status:'pending',records:[]};
 $('local-review').hidden=false;$('local-review-sensor').value='fixed-rgb';$('review-segmentation').value='unreviewed';$('review-evidence').value='unreviewed';$('review-note').value='';$('save-local-review').disabled=false;
 $('local-review-status').textContent='尚无审核记录';await drawLocalReview();
 $('local-perception-status').textContent=`真实本地推理完成 · 2 路 RGB · ${records.reduce((s,r)=>s+r.inferenceMs,0).toFixed(1)} ms 模型计算累计 · 当前仅记录感知，未自动执行动作`;
 return run;
}
async function drawLocalReview(){
 const packet=localReviewPackets.get($('local-review-sensor').value),canvas=$('local-review-canvas'),context=canvas.getContext('2d');
 if(!packet?.image){context.clearRect(0,0,canvas.width,canvas.height);return;}
 const image=new Image();image.src=packet.image;await image.decode();context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
 const run=localPerceptionRuns.find(item=>item.observationId===`${episode.id}:${packet.tick}`),record=run?.records.find(item=>item.sensorId===packet.sensorId);
 const existing=run?.humanEvidenceReview?.records.find(item=>item.sensorId===packet.sensorId);$('review-segmentation').value=existing?.segmentationQuality??'unreviewed';$('review-evidence').value=existing?.visibleEvidence??'unreviewed';$('review-note').value=existing?.note??'';
 if(!record)return;context.strokeStyle='#00ff75';context.lineWidth=3;context.fillStyle='rgba(0,255,117,.16)';
 for(const region of record.regions??[]){if(!region.polygon?.length)continue;context.beginPath();region.polygon.forEach(([x,y],i)=>i?context.lineTo(x*canvas.width/record.width,y*canvas.height/record.height):context.moveTo(x*canvas.width/record.width,y*canvas.height/record.height));context.closePath();context.fill();context.stroke();}
}
function recordLocalReview(){
 const run=localPerceptionRuns.at(-1),sensorId=$('local-review-sensor').value;
 if(!run||!['fixed-rgb','robot-rgb'].includes(sensorId))throw Error('没有可审核的本地推理记录');
 const segmentation=$('review-segmentation').value,evidence=$('review-evidence').value;
 if(segmentation==='unreviewed'||evidence==='unreviewed')throw Error('请分别完成分割质量和可见证据审核；不确定也是有效选择');
 const review=run.humanEvidenceReview,record={sensorId,reviewedAt:new Date().toISOString(),segmentationQuality:segmentation,visibleEvidence:evidence,note:$('review-note').value.trim()||null};
 const old=review.records.findIndex(item=>item.sensorId===sensorId);if(old>=0)review.records[old]=record;else review.records.push(record);
 review.status=review.records.length===2?'complete':'partial';$('local-review-status').textContent=`已记录 ${review.records.length}/2 路人工审核；请保存回合以落盘`;
 $('local-perception-result').textContent=JSON.stringify(run,null,2);return record;
}
function currentPolicyInput(options={}){
 const p=episode.proprioception(),task=taskRuntime?.snapshot();
 if(task&&p.activeTask)p.activeTask={...p.activeTask,taskId:task.id,elapsedTicks:task.elapsedTicks,maxDurationTicks:task.maxDurationTicks};
 if(isVisual())return visualInput(p,lastPackets,actionHistory,episode.visualObservation.id);
 if(!(episode instanceof CandidateEpisode))return policyInput(p,lastPackets,actionHistory,options);
 if(candidateCatalog?.generatedAtTick!==episode.tick)refreshCandidates();
 const observationTick=lastPackets[0]?.tick;
 return candidateInput(p,lastPackets,actionHistory,episode.candidates(),{...options,group:candidateGroup,fixedRgbReference,referenceScreenPresent,
  verificationStatus:candidateGroup==='A'?null:candidateVerificationStatus({tick:p.tick,frames:publicFrames,history:actionHistory,
   initialTarget:fixedEvidenceTarget(),referenceScreenPresent,stableHeatNormal:episode instanceof OodEpisode}),
  recentViews:surveyViews.filter(v=>v.tick<observationTick&&observationTick-v.tick<=1200).slice(-2).map(v=>({...v,
   screenPresent:publicFrames.find(frame=>frame.tick===v.tick)?.screenPresent??null}))});
}
function currentLocalInput(){
 const input=currentPolicyInput({includeCues:true});
 input.history=actionHistory.slice(-20).map(({tick,action,result})=>({tick,action:structuredClone(action),result:structuredClone(result)}));
 input.publicFrames=publicFrames.slice(-3);
 input.referenceScreenPresent=referenceScreenPresent;
 input.fixedRgbTarget=fixedEvidenceTarget();
 input.fixedRgbChangePixels={referenceTick:0,current:input.publicFrames.at(-1)?.rgb??null,
  history:input.publicFrames.slice(0,-1).map(frame=>({tick:frame.tick,valid:frame.valid,
   warmChangePixels:frame.rgb?.warmChangePixels??0,blueChangePixels:frame.rgb?.blueChangePixels??0,
   warmChangeDelta:frame.rgb?.warmChangeDelta??null,intervalWarmChangePixels:frame.rgb?.intervalWarmChangePixels??null}))};
 input.canWork=Object.fromEntries(input.map.targets.map(({id})=>[id,episode.canSuppress(id).ok]));
 return input;
}
async function inferPublicVision(packets){
 const rgb=packets.filter(p=>['fixed-rgb','robot-rgb'].includes(p.sensorId)&&p.valid&&p.image);
 if(rgb.length!==2||rgb[0].tick!==rgb[1].tick)throw Error('local YOLO requires two synchronized RGB samples');
 const records=[];
 for(const p of rgb){
  const response=await fetch('/fire-demo-api/local-perception',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
   episodeId:p.episodeId,observationId:p.episodeId+':'+p.tick,captureTick:p.tick,simTime:p.simTime,sensorId:p.sensorId,image:p.image})});
  if(!response.ok)throw Error('local YOLO returned HTTP '+response.status);
  records.push(await response.json());
 }
 return records;
}
let collecting=false;
const FEATURE_WIDTH=FEATURE_NAMES.length;
const activePolicyMode=()=>comparison?.policyMode??comparison?.localMode??(comparison?'cloud':$('policy-mode').value);

async function collectTrainingEpisode(spec){
 if(!(episode instanceof CandidateEpisode)||isVisual())throw Error('collector requires dynamic candidates');
 candidateGroup='C';episode=new CandidateEpisode(nav,candidateGeometry,spec.config,spec.seed,spec.episodeId);
 actionHistory=[];policySteps=[];publicFrames=[];lastPackets=[];fixedBaseline=null;previousFixedRgb=null;fixedRgbReference=null;referenceScreenPresent=null;initialTarget=null;
 surveyViews=[];baselines.clear();taskRuntime=null;modelRun=null;policy=null;cancelRequested=false;stopRequested=false;
 const decisions=[];
 await observe();
 for(let n=0;n<48&&!episode.done;n++){
  const input=currentLocalInput(),captureTick=input.proprioception.tick;
  const packets=lastPackets,frame=input.publicFrames.at(-1);
  const features=extractPublicFeatures(input,{previous:{vector:decisions.at(-1)?.features}});
  const yolo=await inferPublicVision(packets);
  const demonstrated=demonstrate(input,initialTarget,decisions);
  const perturb=n===0&&spec.perturb===true;
  const proposed=perturb?{type:'wait',duration:6}:demonstrated;
  if(spec.config.decisionLatency)episode.elapse(spec.config.decisionLatency);
  if(episode.done)break;
  let action=proposed,review=null;
  if(action.type==='moveTo')action=rebindCandidateAction(action,input.map.candidates,episode.candidates())?.action??{type:'wait',duration:6};
  if(action.type==='report'&&action.conclusion!=='unresolved'){
   review=await checkCandidateReport(action,{captureTick,capturedConflictVersion:conflictVersion});
   if(!review.ok)action={type:'wait',duration:6};
  }
  // Recovery rows after the injected opening action remain eligible for training.
  const label=actionIndex(proposed,input);
  if(label==null)throw Error('demonstration action outside the public action table');
  if(!episode.done){
   const tool=await callLocalExecutor(action);
   actionHistory.push({tick:captureTick,action,result:tool.result,finishedTick:tool.finishedTick});
   decisions.push({step:n,captureTick,features,frame:structuredClone(frame),legal:legalMask(input),actionIndex:label,perturb,proposed,action,review,
    receipt:tool.result,frame,input:{proprioception:input.proprioception,map:input.map,verificationStatus:input.verificationStatus,history:input.history,publicFrames:input.publicFrames,canWork:input.canWork},
    perception:yolo,yoloFeatures:extractYoloFeatures(yolo)});
  }
  if(!episode.done&&lastPackets[0]?.tick!==episode.tick)await observe();
 }
 while(!episode.done)episode.step();
 sync();
 const log=episode.export();
 const restored=replayCandidates(log,nav,candidateGeometry);
 if(JSON.stringify(restored.state())!==JSON.stringify(episode.state()))throw Error('training episode replay mismatch');
 const {candidateGeometry:geometry,...trace}=log;
 trace.candidateGeometrySha256=geometry.sourceSha256;
 trace.observations=trace.observations.map(({image,...packet})=>packet);
 return {episodeId:spec.episodeId,split:spec.split,seed:spec.seed,config:log.config,complete:true,perturb:spec.perturb===true,
  decisions,replayError:0,trace};
}
let trainingCollectionPromise=null;
async function startTrainingCollection(plan,{batchId,limit=Infinity,start=0}={}){
 if(trainingCollectionPromise)throw Error('training collection already running');
 if(!Array.isArray(plan?.episodes)||!plan.episodes.length||!/^[a-z0-9][a-z0-9-]{0,59}$/.test(batchId??''))throw Error('invalid independent episode plan or batch ID');
 const suffix='?batch='+encodeURIComponent(batchId);
 const progress=value=>{document.documentElement.dataset.trainingProgress=JSON.stringify(value);};
 trainingCollectionPromise=(async()=>{
  busy=true;collecting=true;controls(true);
  const saved=await fetch('/fire-demo-api/policy-training-status'+suffix).then(r=>r.json()),existing=new Set(saved.episodeIds??[]);
  const selected=plan.episodes.slice(start,start+limit);
  let completed=0,safetyPassing=0;
  for(const spec of selected){
   if(existing.has(spec.episodeId)){completed++;continue;}
   const row=await collectTrainingEpisode(spec);
   if(row.trace.final.outcome.success)safetyPassing++;
   let error;
   for(let attempt=0;attempt<4;attempt++){
    try{
     const response=await fetch('/fire-demo-api/policy-training-save'+suffix,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(row)});
     if(!response.ok)throw Error(await response.text());
     error=null;
     break;
    }catch(e){error=e;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
   }
   if(error)throw error;
   progress({completed:++completed,total:selected.length,safetyPassing,lastEpisode:row.episodeId,lastOutcome:row.trace.final.outcome.conclusion,replayError:0});
  }
  progress({completed,total:selected.length,safetyPassing,done:true});
 })().catch(error=>{
  progress({error:error.message});console.error(error);
 }).finally(()=>{trainingCollectionPromise=null;busy=false;collecting=false;controls(!loaded);});
 return {started:true,batchId,total:Math.min(plan.episodes.length-start,limit)};
}
function refreshCandidates(){
 $('visual-panel').hidden=!isVisual()||!visualSelection;document.querySelector('.candidate-panel').hidden=isVisual();
 candidateCatalog=!isVisual()&&episode instanceof CandidateEpisode?episode.candidates():null;
 const options=candidateCatalog?.candidates??[];const selection=$('candidate-select').value;
 $('candidate-select').replaceChildren(...options.map((c,i)=>new Option(`${i+1} · ${c.target==='tv'?'电视':c.target==='stove'?'灶台':c.target}${c.role==='work'?'处置':'观察'} · 路程 ${c.pathLength.toFixed(2)} m · 几何通视 ${Math.round(c.geometricVisibility*100)}%`,c.id)));
 if(options.some(c=>c.id===selection))$('candidate-select').value=selection;
 $('candidate-summary').textContent=candidateCatalog?`t=${episode.time.toFixed(2)} s 更新 · ${options.length} 个候选位置 · 蓝色观察 / 橙色处置 · 黄色为选中位置与路径。到位后重新采集。`:'固定点位对照模式：沿用原有五个点位。';
 $('candidate-empty').textContent=candidateCatalog?candidateCatalog.targets.filter(t=>!t.workCandidates||!t.observationCandidates).map(t=>`${t.id==='tv'?'电视':t.id==='stove'?'灶台':t.id}：${!t.observationCandidates?'无可达通视观察点；':''}${!t.workCandidates?'无可达通视处置点':''}`).join(' / '):'';
 renderCandidates();
}
function renderCandidates(){
 for(const child of [...candidateRoot.children]){for(const instance of child.render?.meshInstances??[])instance.material.destroy();child.destroy();}candidateMarkers=[];
 for(const [i,c]of (candidateCatalog?.candidates??[]).entries()){
  const chosen=c.id===selectedCandidate,existing=candidateMarkers.find(m=>m.key===JSON.stringify(c.position));
  if(existing){existing.label+='/'+(i+1);if(chosen||c.role==='work')existing.entity.render.meshInstances[0].material.setParameter('uColor',chosen?[1,.9,.15]:[1,.45,.08]);continue;}
  const entity=new pc.Entity(c.id);
  entity.addComponent('render',{type:'sphere',material:flat('candidate-'+i,chosen?[1,.9,.15]:c.role==='work'?[1,.45,.08]:[.1,.65,1])});
  entity.setPosition(c.position[0],.08,c.position[1]);entity.setLocalScale(.12,.12,.12);candidateRoot.addChild(entity);candidateMarkers.push({entity,key:JSON.stringify(c.position),label:String(i+1)});
 }
 if(isVisual()&&episode.lastGrounding){
  const g=episode.lastGrounding;
  for(const [label,p,color]of [['选点深度',g.anchor,[.2,1,.6]],['实际落脚',g.position?[g.position[0],.08,g.position[1]]:null,[1,.9,.15]],['疑似表面',g.suspectedFire?.anchor,[.9,.3,1]]]){
   if(!p)continue;const entity=new pc.Entity(label);entity.addComponent('render',{type:'sphere',material:flat('visual-'+label,color)});entity.setPosition(...p);entity.setLocalScale(.1,.1,.1);candidateRoot.addChild(entity);candidateMarkers.push({entity,key:label,label});
  }
 }
 const path=episode?.pending?.type==='moveTo'?episode.pending.path:isVisual()?episode.lastGrounding?.path??[]:[];
 for(let i=1;i<path.length;i++){
  const a=path[i-1],b=path[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]),entity=new pc.Entity('Selected path');
  entity.addComponent('render',{type:'box',material:flat('path-'+i,[1,.85,.12])});entity.setPosition((a[0]+b[0])/2,.035,(a[1]+b[1])/2);
  entity.setLocalScale(.025,.025,d);entity.setEulerAngles(0,Math.atan2(b[0]-a[0],b[1]-a[1])*180/Math.PI,0);candidateRoot.addChild(entity);
 }
}
function drawCandidateLabels(context){
 context.font='bold 16px sans-serif';context.textAlign='center';
 for(const {entity,label}of candidateMarkers){const p=spectatorCamera.camera.worldToScreen(entity.getPosition());if(p.z<=0||p.x<0||p.x>960||p.y<0||p.y>540)continue;const width=context.measureText(label).width+10;context.fillStyle='#06101a';context.fillRect(p.x-width/2,p.y-24,width,20);context.fillStyle='#fff';context.fillText(label,p.x,p.y-8);}
}
function drawVisualSelection(){
 const revision=++visualCanvasRevision,sensor=visualSelection?.sensorId,p=visualSelectionPackets.find(p=>p.sensorId===sensor),target=$('visual-image'),context=target.getContext('2d');
 context.clearRect(0,0,960,540);if(!p?.valid){$('visual-caption').textContent='此传感器缺帧，不能选点';return;}
 const img=new Image();img.onload=()=>{if(revision!==visualCanvasRevision)return;context.drawImage(img,0,0,960,540);
  for(const [s,point,color,label]of [[visualSelection?.sensorId,visualSelection?.point,'#39f8a5','站立'],[visualSelection?.suspectedFire?.sensorId,visualSelection?.suspectedFire?.point,'#ed73ff','疑似表面']]){
   if(s!==sensor||!point)continue;const [x,y]=[point[0]*960,point[1]*540];context.strokeStyle=color;context.lineWidth=3;context.beginPath();context.moveTo(x-12,y);context.lineTo(x+12,y);context.moveTo(x,y-12);context.lineTo(x,y+12);context.stroke();context.fillStyle=color;context.font='20px sans-serif';context.fillText(label,x+14,y-10);
  }
 };img.src=p.image;$('visual-caption').textContent=`${sensor} · 原始快照 tick ${p.tick} · 绿色：站立；紫色：疑似表面。标记不进入模型。`;
}
function renderLog(){
 const names={visualMove:'图像选点移动',moveTo:'移动',suppress:'模拟处置',wait:'等待复核',report:'提交结论'};
 $('log').textContent=(policy?.decisions??[]).map(d=>`${(d.tick*.05).toFixed(2)}s ${names[d.action.type]??d.action.type} ${d.action.viewpoint??d.action.conclusion??''}\n${d.reason}`).join('\n\n')||episode.events.filter(e=>e.type==='action-result').map(e=>`${e.simTime.toFixed(2)}s ${e.action}: ${e.reason}`).join('\n');$('log').scrollTop=$('log').scrollHeight;
 if(episode.done){const o=episode.outcome,labels={controlled:'完成处置与复核',normal:'正常用火，无需处置',unresolved:'证据不足，未确认',timeout:'回合超时'};$('outcome').dataset.status=o.success?'pass':'fail';$('outcome').textContent=`${o.success?'✅ 通过':'❌ 未通过'} · ${labels[o.conclusion]??o.conclusion}\n仿真用时 ${episode.time.toFixed(2)} 秒 / 消耗资源 ${o.resourceUsed.toFixed(2)}\n${o.verified?'已取得间隔复核证据':o.normalVerified?'已取得两次固定监控证据':'当前证据不足'}`;}else{$('outcome').removeAttribute('data-status');}
}
async function manualAct(action){const tick=episode.tick;const result=await act(action);const receipt=structuredClone(episode.lastResult??result);actionHistory.push({tick,action:structuredClone(action),result:receipt});policySteps.push({tick,action:structuredClone(action),source:'operator',result:receipt});return result;}
async function act(action,{onProgress=null,progressTicks=20}={}){
 if(action.type==='visualMove'){visualSelection=structuredClone(action);if(action.observationId===episode.visualObservation?.id)visualSelectionPackets=lastPackets; $('visual-panel').hidden=false;drawVisualSelection();}
 const previousGrounding=episode.lastGrounding,result=episode.command(action);
 if(result.ok&&['moveTo','suppress'].includes(action.type))conflictVersion++;
 if(action.type==='visualMove'){$('visual-output').textContent=JSON.stringify({proposal:action,execution:episode.lastGrounding!==previousGrounding?episode.lastGrounding:result},null,2);renderCandidates();}
 if(action.type==='moveTo'&&result.ok){selectedCandidate=action.viewpoint;renderCandidates();}renderLog();if(!result.ok)return result;const startedTick=episode.tick;let lastProgressTick=startedTick;advancing=true;
 try{while(episode.pending&&!episode.done){if(collecting||comparison?.stepLocalTasks&&!modelRequestInFlight||comparison?.delaySeconds!=null)episode.step();else await frame();if(cancelRequested&&episode.pending){episode.cancelPending('operator-stop');break;}if(!episode.pending)break;if(onProgress&&episode.tick-lastProgressTick>=progressTicks){lastProgressTick=episode.tick;await onProgress({startedTick,tick:episode.tick,task:episode.proprioception().activeTask});}}}
 finally{if(!modelRequestInFlight)advancing=false;}sync();renderLog();if(action.type==='visualMove')drawVisualSelection();return episode.done&&!['stop','report'].includes(action.type)?{ok:false,reason:'episode-ended',action:action.type}:episode.lastResult??result;
}
function shouldContinueImmediateSpray(target){
 if(!target||episode.proprioception().resources<1||!episode.canSuppress(target).ok)return false;
 const latest=publicFrames.at(-1);
 return Boolean(latest?.valid&&latest.target===target&&latest.visibility>=.222&&latest.thermal?.hotPixels>0);
}
const localToolNames={visualMove:'navigate_to_visual_point',moveTo:'navigate_to_waypoint',survey:'survey_targets',wait:'wait_and_observe',suppress:'run_suppression_skill',suppressAndVerify:'suppress_and_verify',report:'report_episode'};
async function callLocalExecutor(action,options={}){
 const startedTick=episode.tick,tool=localToolNames[action.type]??'reject_unknown_action';
 if(!taskRuntime||taskRuntime.episodeId!==episode.id)taskRuntime=new LocalTaskRuntime(episode.id);
 const maxDurationTicks=PLAN_ACTIONS.includes(action.type)?1200:Number.isFinite(action.duration)?Math.min(1200,Math.ceil(action.duration/.05)):1200;taskRuntime.start(action,startedTick,{maxDurationTicks});
 const onProgress=async progress=>{
  const status=taskRuntime.progress(progress.tick,progress.task);
  if(status.timedOut){episode.cancelPending('task-timeout');return;}
  await options.onProgress?.({...progress,taskHandle:status.task});
 };
 let receipt;
 const plansEnabled=episode instanceof CandidateEpisode&&!isVisual()&&candidateGroup!=='A';
 if(plansEnabled&&(PLAN_ACTIONS.includes(action.type)||action.type==='wait'&&action.duration>=4)){
  const earlier=lastPackets.length?{tick:lastPackets[0].tick,packets:lastPackets}:null;
  const coolingWait=action.type==='wait'&&actionHistory.some(row=>row.result?.used>0||
   row.result?.steps?.some(step=>step.action.type==='suppress'&&step.result?.used>0));
  const adaptive=modelActive&&modelRun?.commanderDirective==='delegate_suppress'&&
   (action.type==='suppressAndVerify'||coolingWait);
  const onPublicObservation=adaptive?({phase,elapsedSeconds,steps})=>{
   // The outer plan is recorded only after it finishes. Include its actual primitive receipts now.
   const history=phase==='suppressAndVerify'?[...actionHistory,...steps]:actionHistory;
   const review=reviewCandidateReport({conclusion:'controlled',captureTick:episode.tick,frames:publicFrames,
    history,initialTarget:fixedEvidenceTarget()});
   if(review.ok)return {stop:true,reason:'public-controlled-review-ready'};
   if(phase==='suppressAndVerify'&&publicThermalNeedsRepeat({target:action.target,elapsedSeconds,
    resources:episode.proprioception().resources,frames:publicFrames.slice(-3)}))
    return {stop:true,reason:'public-thermal-remains-hot'};
   return null;
  }:undefined;
  const onImmediateObservation=adaptive&&action.type==='suppressAndVerify'?()=>{
   if(shouldContinueImmediateSpray(action.target))
    return {stop:true,reason:'public-thermal-still-burning-continue-spray'};
   return null;
  }:undefined;
  const plan=await executeCandidatePlan({action,proprioception:()=>episode.proprioception(),
   getCandidates:()=>episode.candidates().candidates,canWork:target=>episode.canSuppress(target),targets:candidateCatalog.targets,
   act:primitive=>act(primitive,{onProgress}),observe,cancelled:()=>cancelRequested,onPublicObservation,onImmediateObservation});
  surveyViews=[...(earlier?[earlier]:[]),...plan.views].filter(v=>v.tick<lastPackets[0]?.tick).slice(-2);
  receipt={ok:plan.ok,reason:plan.reason,action:action.type,steps:plan.steps,observationTicks:plan.views.map(v=>v.tick)};
 }else{
  receipt=structuredClone(await act(action,{...options,onProgress}));
 }
 const task=taskRuntime.finish(episode.tick,receipt);
 return {tool,taskId:task.id,status:task.status,maxDurationTicks,arguments:structuredClone(action),startedTick,finishedTick:episode.tick,simulatedDurationSeconds:(episode.tick-startedTick)*.05,result:receipt};
}
function reset(){
 if(modern){apartmentStills={};displayFrames=0;displayInterval=0;}
 if((navScene||$('scenario').value==='DEMO01')&&!showcaseVolume)throw Error('DEMO01 cache is not loaded');
 if(volume)volume.entity.enabled=false;
 volume=navScene||$('scenario').value==='DEMO01'?showcaseVolume:standardVolume;
 extinguisher?.reset();extinguisher?.setEnabled(navScene||$('scenario').value==='DEMO01');
 fireAmbience.reset();presentation?.reset();
 resetGaitState();
 if((navScene||$('scenario').value==='DEMO01'))$('show-candidates').checked=false;
 visualRgbReferences.clear();
 scenePaused=false;$('pause-scene').textContent='暂停仿真';
 const selected=oodCase()?getOodCase($('scenario').value):getCase($('scenario').value);
 if(selected.split==='reserved'&&!(comparison?.split==='reserved'&&comparison.reservedEvaluation===true))throw Error('reserved case is not available in development UI');
 if(selected.split==='ood'){$('navigation-mode').value='dynamic';candidateGroup='C';}
 const runId=crypto.randomUUID();
 if(navScene){
  episode=createNavEpisode(runId,navId);nav=episode.nav;
  $('nav-events').replaceChildren();drawOnlineMap();
 }else if(selected.split==='ood'){
  const geometry=extendOodGeometry(candidateGeometry,selected.config,depthGeometry);
  episode=new OodEpisode(nav,geometry,selected.config,selected.seed,runId);
 }else if($('navigation-mode').value==='visual'){
  episode=new VisualEpisode(nav,candidateGeometry,depthGeometry,selected.config,selected.seed,runId);
 }else{
  episode=$('navigation-mode').value==='dynamic'?new CandidateEpisode(nav,candidateGeometry,selected.config,selected.seed,runId):
   new ($('engine').value==='continuous'?ThermalEpisode:Episode)(nav,selected.config,selected.seed,runId);
 }
 warmPanel.enabled=episode.ood?.scene==='warm-panel';
 sideTable.enabled=episode.ood?.scene==='side-table';
 const anchor=[4.25,.65,-4.43];
 if(sideTable.enabled||episode.ood?.scene==='unregistered-table-fire'){
  sideTable.enabled=true;
  const position=episode.ood.sourcePosition??episode.geometry.targets.table.position;
  volume.place(position.map((value,i)=>value-anchor[i]),[.62,.75,.62],anchor);
 }else volume.place();
 selectedCandidate=null;visualSelection=null;visualSelectionPackets=[];visualCanvasRevision++;$('visual-output').textContent='等待当前图像';$('local-perception-result').textContent='尚未运行本地感知';$('local-perception-status').textContent='本地感知为显式操作；不会自动调用，也不会自动执行动作。';$('local-review').hidden=true;$('local-review-status').textContent='尚无审核记录';localPerceptionRuns=[];localReviewPackets=new Map();refreshCandidates();$('engine').disabled=$('navigation-mode').value!=='fixed';resetShowcaseOrbit();policySteps=[];actionHistory=[];
 policy=null;policyKind='manual';modelRun=null;taskRuntime=null;cancelRequested=false;localFeatureSequence=[];rgbSentinel=null;lastPackets=[];surveyViews=[];lastSaved=null;baselines.clear();$('outcome').textContent='';$('status').textContent=isVisual()?(serviceAvailable?'点击「运行模型闭环」，模型将根据三路观测决定下一步，无需手动选点。':'模型服务未连接，可查看三路观测。'):serviceAvailable?'场景就绪 · 可运行案例、规则或模型闭环':'场景就绪 · 可运行案例或规则演示';$('error').textContent='';$('validation').textContent='尚未校验';sync();renderLog();
 publicFrames=[];fixedBaseline=null;previousFixedRgb=null;fixedRgbReference=null;referenceScreenPresent=null;initialTarget=null;conflictVersion=0;
 observer.reset();if($('nav-events'))$('nav-events').replaceChildren();if($('nav-depth-caption'))$('nav-depth-caption').textContent='等待深度扫描';if(exportUrl){URL.revokeObjectURL(exportUrl);exportUrl=null;}$('download-log').hidden=true;
}
function verify(){const log=episode.export(),r=navScene?replayNav(log):log.schema==='fire-episode-visual-v1'?replayVisual(log,nav,candidateGeometry,depthGeometry):(log.schema==='fire-episode-candidates-v1'?(trace,scene)=>replayCandidates(trace,scene,trace.candidateGeometry,episode instanceof OodEpisode?OodEpisode:undefined):log.schema==='fire-episode-v3-thermal-prototype'?replayThermal:replay)(log,nav),pass=JSON.stringify(r.state())===JSON.stringify(episode.state());const result={pass,tick:episode.tick,commands:log.commands.length,observations:log.observations.length,synchronized:log.observations.every(p=>p.tick*.05===p.simTime),robot:rig.getStatus(),volumeFrames:volume.meta.frames.length,runtimeErrors};$('validation').textContent=JSON.stringify(result,null,2);return result;}
async function save(){if(modern)await frame();
 const log=episode.export();
 if(modern)log.presentation={stills:apartmentStills,fps:displayInterval>0?displayFrames/displayInterval:null};log.demoVersion='fire-app-demo-v1';log.environment=isVisual()?'visual-continuous':episode instanceof CandidateEpisode?'dynamic-continuous':$('engine').value;log.policyKind=policyKind;log.modelRun=modelRun;log.localPerceptionRuns=structuredClone(localPerceptionRuns);log.suite={version:oodCase()?OOD_VERSION:SUITE_VERSION,caseId:$('scenario').value,split:oodCase()?'ood':comparison?.split==='reserved'?'reserved':'development'};log.policySteps=policySteps;log.decisions=policy?.decisions??[];log.validation=verify();log.assets={apartmentSha256:nav.data.sourceSha256,volumeReferenceSha256:volume.meta.pyroLook.referenceSha256,volumeGrid:volume.meta.dimensions};if(!serviceAvailable){exportUrl=URL.createObjectURL(new Blob([JSON.stringify(log,null,2)],{type:'application/json'}));const link=$('download-log');link.href=exportUrl;link.download=`fire-demo-${episode.id??Date.now()}.json`;link.hidden=false;lastSaved={path:'离线日志已准备，请点击下载',offline:true};$('status').textContent=lastSaved.path;return lastSaved;}const response=await fetch(modelApi('save-run'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(log)});if(!response.ok)throw Error(await response.text());lastSaved=await response.json();$('status').textContent='已保存：'+lastSaved.path;return lastSaved;}
async function scriptedDemo(){
 if(isVisual())throw Error('脚本演示请切换到候选点或固定点位对照');
 reset();policyKind='scripted-demo';scriptActive=true;scriptStop=false;observer.stage('固定脚本演示 · 未调用模型');$('status').textContent='正在运行案例脚本';$('stop-script').disabled=false;
 try{
  const normal=['D09','D10'].includes($('scenario').value);
  const actions=normal?[{type:'wait',duration:6},{type:'wait',duration:6}]:[{type:'wait',duration:6},{type:'moveTo',viewpoint:episode.kitchen?'kitchen':'operate'},
   {type:'suppress',target:episode.kitchen?'stove':'tv',duration:5},...[3,3,3,6,15].map(duration=>({type:'wait',duration}))];
  await observe();await previewInput();
  for(const plannedAction of actions){
   let action=plannedAction;if(action.type==='moveTo'&&episode instanceof CandidateEpisode){const candidate=episode.candidates().candidates.find(c=>c.target===(episode.kitchen?'stove':'tv')&&c.role==='work');if(!candidate){$('model-status').textContent='当前没有合适的处置候选点，脚本停止';break;}action={type:'moveTo',viewpoint:candidate.id};}
   if(scriptStop||episode.done)break;
   const step={tick:episode.tick,observationIndices:lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId)),history:structuredClone(actionHistory.slice(-20)),action:structuredClone(action),source:'script'};
   await act(action);step.result=structuredClone(episode.lastResult);policySteps.push(step);actionHistory.push({tick:step.tick,action:step.action,result:step.result});
   await observe();if(!episode.done)await previewInput();
  }
  observer.stage(scriptStop?'已结束脚本':'案例演示完成');
  $('model-status').textContent='固定脚本演示结束；未调用模型，未自动宣告处置成功。';await save();
 }finally{scriptActive=false;$('stop-script').disabled=true;}
}
async function baseline(){
 if(isVisual())throw Error('规则基线请切换到候选点或固定点位对照');
 reset();policyKind='rule';policy=episode instanceof CandidateEpisode?new CandidateRulePolicy():new RulePolicy();await observe();
 while(!episode.done){
  let indices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));
  if(episode.config.decisionLatency){episode.elapse(episode.config.decisionLatency);sync();await frame();if(episode.done)break;}
  const publicInput=currentPolicyInput({includeCues:true});
  const action=policy.decide(publicInput);if(!action)break;
  const step={tick:episode.tick,observationIndices:indices,proprioception:publicInput.proprioception,history:structuredClone(actionHistory.slice(-20)),action:structuredClone(action)};
  await act(action);step.result=structuredClone(episode.lastResult);policySteps.push(step);actionHistory.push({tick:step.tick,action:step.action,result:step.result});
  if(!episode.done)await observe();
 }
 renderLog();verify();await save();return {caseId:$('scenario').value,path:lastSaved.path,outcome:episode.outcome};
}
async function inspectInput(input){
 if(!serviceAvailable)throw Error('本地模型服务未连接；当前三路快照仍可查看，可继续案例演示并导出日志');
 const r=await fetch(modelApi('model-inspect'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
 if(!r.ok){const detail=await r.text();throw Error(`本地模型服务不可用（HTTP ${r.status}）：${detail.slice(0,600)}`);}return r.json();
}
async function previewInput(){
 if(navScene)return;
 if(episode.done)throw Error('回合已结束；请先重置再预览新的模型输入');
 const input=currentPolicyInput(),turn=observer.begin(input,{preview:true});
 try{observer.inspect(turn,await inspectInput(input));}catch(e){observer.error(turn,e.message);$('model-status').textContent=e.message;}
}
function modelApi(endpoint){
 const params=new URLSearchParams();
 if(comparison?.run)params.set('run',comparison.run);
 else if(oodCase())params.set('case',$('scenario').value);
 const provider=$('model-provider')?.value;
 if(comparison?.modelPreset)params.set('modelPreset',comparison.modelPreset);
 else if(provider)params.set('modelPreset',provider);
 return '/fire-demo-api/'+endpoint+(params.size?'?'+params:'');
}
function beginModelRequest(input,indices){
 const turn=observer.begin(input);observer.stage(input.proprioception.busy?'本地技能执行中 · 并行请求下一决策':'准备模型输入');
 const captureTick=input.proprioception.tick,startedAt=performance.now(),capturedConflictVersion=conflictVersion;
 if(comparison?.delaySeconds!=null){
  const action=injectedProposal(input);
  const issue=structuredClone({action,captureTick,source:'deterministic-public-pixel-rule'});
  const reply={ok:true,action,callId:null,latencyMs:comparison.delaySeconds*1000,usage:null,injected:issue};
  observer.reply(turn,reply);
  return Promise.resolve({reply,turn,input,indices,captureTick,wallMs:0,capturedConflictVersion});
 }
 const selectedPolicy=activePolicyMode()==='MLLM_GC'?'GC_all':activePolicyMode();
 if(LOCAL_MODES[selectedPolicy]){
  const localInput=currentLocalInput(),packets=lastPackets;
  modelRequestCaptureTick=captureTick;modelRequestStartedAt=startedAt;modelRequestInFlight=true;
  const promise=(async()=>{let reply;
   try{
    if(!(episode instanceof CandidateEpisode)||isVisual())throw Error('本地策略仅支持动态候选导航');
    const variant=LOCAL_MODES[selectedPolicy];
    const goalConditioned=Object.hasOwn(GC_MODES,selectedPolicy)&&selectedPolicy!=='GC_tv_slots';
    const goal=modelRun?.goalTarget;
    const vision=variant==='gru_pixel_yolo'||selectedPolicy==='GC_yolo_all'?await inferPublicVision(packets):[];
    const previous=localFeatureSequence.at(-1)?.slice(0,goalConditioned?GC_FEATURE_NAMES.length:FEATURE_WIDTH);
    const vector=goalConditioned?extractGoalConditionedFeatures(localInput,goal,{previous:{vector:previous}}):
     extractPublicFeatures(localInput,{previous:{vector:previous}});
    const yoloVector=vision.length?extractYoloFeatures(vision):[];
    const onlineVector=variant==='mlp_reactive'?extractReactiveFeatures(vector):vector;
    if(!['mlp_ledger','mlp_reactive'].includes(variant))localFeatureSequence.push(onlineVector.concat(yoloVector));
    const sequence=variant==='mlp_ledger'?[removeTemporalFeatures(vector)]:variant==='mlp_reactive'?[onlineVector]:localFeatureSequence;
    const r=await fetch('/fire-demo-api/local-policy-decide',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({variant,sequence})});
    if(!r.ok)throw Error('本地策略 worker HTTP '+r.status+': '+await r.text());
    const raw=await r.json();
    const continuousSpray=modelRun?.commanderDirective==='delegate_suppress'&&shouldContinueImmediateSpray(goal);
    const canKeepSpraying=continuousSpray&&Boolean(decodeGcAction(2,localInput,goal));
    const decode=goalConditioned?(index,input)=>gcDirectiveMasksAction(index,modelRun?.commanderDirective)||canKeepSpraying&&(index===3||index===7)?
     null:decodeGcAction(index,input,goal):
     selectedPolicy==='GC_tv_slots'?(index,input)=>TV_SLOT_ACTIONS.includes(index)?maskAndDecodeAction(index,input):null:
     maskAndDecodeAction;
    const selected=selectLegalPrediction(raw,localInput,decode,goalConditioned?{actions:GC_ACTIONS,unresolved:7}:undefined);
    const metadata=localPolicyInfo?.variants?.find(v=>v.variant===variant),suppression=localInput.history.filter(row=>
     ['suppress','suppressAndVerify'].includes(row.action?.type)&&(row.result?.used>0||(row.result?.steps??[]).some(step=>step.action?.type==='suppress'&&(step.result?.used??0)>0))).at(-1);
    const escalatedTargets=modelRun?.hybridEscalatedTargets??[];
    const gate=await choosePolicyReply(selectedPolicy,selected,metadata,localInput,async()=>{
     modelRun.hybridEscalationCount++;
     if(suppression?.action?.target&&!escalatedTargets.includes(suppression.action.target))escalatedTargets.push(suppression.action.target);
     modelRun.hybridEscalatedTargets=escalatedTargets;
     advancing=true;
     const remote=await fetch(modelApi('model-decide'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
     if(!remote.ok)throw Error('C 组升级请求 HTTP '+remote.status);
     return remote.json();
    },{used:modelRun?.hybridEscalationCount??0,maxCalls:2,escalatedTargets});
    const local={variant,confidence:selected.confidence,margin:selected.margin,entropy:selected.entropy,device:selected.device,
     hybridThreshold:metadata?.hybridThreshold??null,hybridMarginThreshold:metadata?.hybridMarginThreshold??null,
     upgraded:gate.upgraded,escalationReason:gate.reason,hybridEscalationCount:modelRun?.hybridEscalationCount??0,
     probabilities:selected.probabilities,rawActionIndex:selected.rawActionIndex,
     actionIndex:selected.actionIndex,inferenceMs:selected.inferenceMs,yoloInferenceMs:vision.reduce((n,r)=>n+r.inferenceMs,0),
     ...(goalConditioned?{publicGoalFeatures:vector}:{})};
    reply=gate.upgraded?{...gate.remote,local}:{ok:true,action:selected.action,callId:null,latencyMs:selected.inferenceMs,usage:null,local};
   }catch(e){reply={ok:false,callId:null,latencyMs:null,error:e.message};}
   finally{modelRequestInFlight=false;if(!episode.pending)advancing=false;sync();}
   observer.reply(turn,reply);return {reply,turn,input,indices,captureTick,responseTick:episode.tick,wallMs:performance.now()-startedAt,capturedConflictVersion};
  })();return promise;
 }
 modelRequestCaptureTick=captureTick;modelRequestStartedAt=startedAt;modelRequestInFlight=true;advancing=true;
 const promise=(async()=>{
  let reply;
  try{
   if(!(episode instanceof CandidateEpisode)||isVisual()||candidateGroup==='A')observer.inspect(turn,await inspectInput(input));
   observer.stage(input.proprioception.busy?'本地执行器继续运行 · 等待下一决策':'等待模型响应 · 仿真继续运行');
   const r=await fetch(modelApi('model-decide'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
   if(!r.ok){const detail=await r.text();throw Error(`本地模型接口 HTTP ${r.status}：${detail.slice(0,600)}`);}reply=await r.json();
  }catch(e){reply={ok:false,callId:null,latencyMs:null,error:e.message};}
  finally{modelRequestInFlight=false;if(!episode.pending)advancing=false;sync();}
  observer.reply(turn,reply);
  return {reply,turn,input,indices,captureTick,responseTick:episode.tick,wallMs:performance.now()-startedAt,capturedConflictVersion};
 })();
 return promise;
}
function injectedProposal(input){
 const latest=publicFrames.at(-1);
 const target=initialTarget;
 const wait=duration=>({type:'wait',duration});
 if(input.proprioception.tick===0)return wait(12);
 const work=()=>input.map.candidates.candidates.find(c=>c.target===target&&c.role==='work');
 const treatmentOccurred=actionHistory.some(h=>h.action.type==='suppress'||h.action.type==='suppressAndVerify');
 const treatmentPending=input.proprioception.activeTask?.type==='suppress';
 const anomaly=latest?.rgb?.warmChangePixels>(target==='stove'?150:550);
 if(treatmentPending)return wait(6);
 if(anomaly||(latest?.thermal?.hotPixels>0&&target==='tv')){
  const duration=Math.min(5,Math.floor(input.proprioception.resources+1e-8));
  if(duration<1)return {type:'report',conclusion:'unresolved'};
  if(candidateGroup!=='A')return {type:'suppressAndVerify',target,duration,verifySeconds:10};
  if(!episode.canSuppress(target).ok)return work()?{type:'moveTo',viewpoint:work().id}:wait(6);
  return {type:'suppress',target,duration};
 }
 if(treatmentOccurred&&latest?.thermal?.hotPixels===0&&latest.visibility>=.222)return {type:'report',conclusion:'controlled'};
 if(!treatmentOccurred&&latest?.tick>=240&&(target==='stove'?latest.rgb?.blueChangePixels>70:latest.visibility>=.222&&latest.thermal?.hotPixels===0))return {type:'report',conclusion:'normal'};
 return wait(6);
}
async function checkCandidateReport(action,envelope){
 const review=()=>reviewCandidateReport({conclusion:action.conclusion,captureTick:envelope.captureTick,frames:publicFrames,
  history:actionHistory,initialTarget:fixedEvidenceTarget(),stableHeatNormal:episode instanceof OodEpisode,
  conflictingAction:envelope.capturedConflictVersion!==conflictVersion});
 return confirmCandidateReport({observe,review,wait:act,canContinue:()=>!episode.done&&!stopRequested});
}
function recordModelCall(envelope,discardReason){
 const {inspection,outputText,...receipt}=envelope.reply;
 const {captureTick,responseTick,input,wallMs}=envelope;
 const call={...receipt,captureTick,responseTick,wallMs,simulatedSecondsElapsed:Number(((responseTick-captureTick)*.05).toFixed(3)),
  simulationSpeed:Number($('speed').value),decisionTick:responseTick,requestDuringLocalTask:Boolean(input.proprioception.busy),
  sourceTaskId:input.proprioception.activeTask?.taskId??null,requestSha256:inspection?.requestSha256??null,local:receipt.local??null};
 if(discardReason)call.discardReason=discardReason;
 modelRun.calls.push(call);
 if(call.local){modelRun.localPredictionCount++;if(call.local.upgraded&&call.callId)modelRun.cloudCallCount++;}else if(call.callId)modelRun.cloudCallCount++;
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
async function supervisedAction(action,source,review=null){
 const tick=episode.tick;
 const tool=await callLocalExecutor(action);
 const step={tick,executionTick:tick,action,source,result:structuredClone(tool.result),localTool:tool,
  ...(review?{reportReview:review}:{})};
 policySteps.push(step);
 actionHistory.push({tick,action,result:step.result,finishedTick:tool.finishedTick});
 policy.decisions.push({tick,action,reason:source});
 if(!episode.done&&lastPackets.some(packet=>packet.tick!==episode.tick))await observe();
 return step.result;
}
async function commandTriage(){
 while(modelRun.commanderCalls.length<COMMANDER_LIMIT&&!episode.done&&!stopRequested){
  const input=currentPolicyInput(),turn=observer.begin(input);
  const captureTick=episode.tick,started=performance.now();
  $('model-status').textContent='正在请求语义裁决';
  modelRequestCaptureTick=captureTick;modelRequestStartedAt=started;modelRequestInFlight=true;advancing=true;
  let reply;
  try{
   const response=await fetch(modelApi('commander-decide'),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({episodeId:episode.id,proprioception:input.proprioception,packets:input.packets,map:input.map,
     visualTargetAnchor:episode.visualTargetRegistration?.anchor,
     sentinel:{triggerReason:modelRun.triggerReason,triggerSimTime:modelRun.triggerSimTime,
      warmChangePixels:modelRun.sentinelTrigger?.warmChangePixels??null}})});
   if(!response.ok)throw Error('语义指挥官 HTTP '+response.status+' '+await response.text());
   reply=await response.json();
  }catch(error){reply={ok:false,error:error.message};}
  finally{advancing=false;modelRequestInFlight=false;modelRequestCaptureTick=null;}
  observer.reply(turn,reply);
  const {inspection,...receipt}=reply;
  modelRun.commanderCalls.push({...receipt,captureTick,responseTick:episode.tick,wallMs:performance.now()-started,
   requestSha256:inspection?.requestSha256??null});
  if(reply.callId)modelRun.cloudCallCount++;
  if(!reply.ok){modelRun.stopReason='commander-request-failed';modelRun.infrastructureFailure=true;return;}
  if(episode.done||stopRequested)return;
  await observe();
  let {directive,target}=reply.action;
  if(directive==='delegate_suppress_visual'){
   const packet=input.packets.find(row=>row.sensorId===reply.action.sensor);
   if(!packet?.valid){modelRun.stopReason='visual-target-sensor-unavailable';observer.executed(turn,{ok:false,reason:modelRun.stopReason});return;}
   const reference=visualRgbReferences.get(packet.sensorId);
   const image=new Image();image.src=packet.image;await image.decode();
   const rgbContext=new OffscreenCanvas(packet.width,packet.height).getContext('2d');
   rgbContext.drawImage(image,0,0);
   const projected=groundVisualDirective(packet,reply.action.point,depthGeometry,input.map.candidates.screenPresent,{
    opaqueBoxes:depthBoxes(),pixels:rgbContext.getImageData(0,0,packet.width,packet.height).data,
    ...($('scenario').value==='DEMO01'?{seedRadiusPixels:Math.ceil(Math.min(packet.width,packet.height)*.02)}:{}),
    reference:reference?.pose===JSON.stringify(packet.pose)?reference.pixels:null});
   if(!projected.ok){modelRun.stopReason=`visual-target-backprojection:${projected.reason}`;observer.executed(turn,{ok:false,reason:modelRun.stopReason});return;}
   const registration=visualTargetRegistration({anchor:projected.anchor,geometry:episode.geometry,depthGeometry,opaqueBoxes:depthBoxes()});
   episode.registerVisualTarget(registration,{replace:Boolean(episode.visualTargetRegistration)});refreshCandidates();
   modelRun.visualLocalization={sensor:reply.action.sensor,point:[...reply.action.point],anchor:[...projected.anchor],
    sampledPoint:projected.sampledPoint??reply.action.point,method:projected.method??'commanded-pixel',
    depth:projected.depth,captureTick:packet.tick,stableSamples:projected.stableSamples,target:'visual_target_1'};
   turn.visualLocalization=modelRun.visualLocalization;
   target='visual_target_1';directive='delegate_suppress';
   await observe();
  }
  if(directive==='inspect_target'){
   if(modelRun.commanderCalls.length>=COMMANDER_LIMIT){modelRun.stopReason='commander-inspection-budget';observer.executed(turn,{ok:false,reason:'commander-inspection-budget'});return;}
   observer.executing(turn,{type:'survey',targets:[target]},'commander');
   const result=await supervisedAction({type:'survey',targets:[target]},'commander-inspection');
   observer.executed(turn,result);
   if(!result.ok){modelRun.stopReason=result.reason;return;}
   continue;
  }
  modelRun.goalTarget=target;
  const cameraTarget=episode.proprioception().cameraTarget;
  const handoff=directive==='delegate_suppress'?delegateHandoffAction({target,
   canWork:goal=>({ok:cameraTarget===goal&&episode.canSuppress(goal).ok}),candidates:episode.candidates().candidates}):
   cameraTarget!==target?{type:'survey',targets:[target]}:null;
  let handoffResult=null;
  if(handoff){
   observer.executing(turn,handoff,'commander');
   handoffResult=await supervisedAction(handoff,handoff.type==='moveTo'?'goal-handoff-work':'goal-handoff-observation');
   if(!handoffResult.ok){
    observer.executed(turn,handoffResult);
    modelRun.stopReason=handoffResult.reason;
    return;
   }
  }
  if(episode.done||stopRequested)return;
  if(directive==='delegate_suppress'){
   const latestFrame=publicFrames.at(-1),commanderCalls=modelRun.commanderCalls.length;
   const review=reviewDelegatedSuppression({latestFrame,target,fixedEvidenceTarget:fixedEvidenceTarget(),commanderCalls});
   if(review.kind!=='proceed'){
    modelRun.commanderDirective=null;
    const reason=review.reason??review.stopReason;
    modelRun.commanderReportReviews.push({tick:latestFrame.tick,target,commanderCalls,ok:false,reason,
     retriageRequired:review.kind==='retriage'});
    observer.executed(turn,{ok:false,reason});
    if(review.kind==='retriage')continue;
    modelRun.stopReason=review.stopReason;
    return;
   }
  }
  modelRun.commanderDirective=directive;
  observer.executed(turn,handoffResult??{ok:true,reason:directive==='delegate_suppress'?'handoff-to-gc-gru':'normal-clearance-handed-off'});
  return;
 }
}
async function runRgbSentinelStartup(){
 rgbSentinel??=createRgbSentinel();
 modelRun.sentinel={sensor:'fixed-rgb',threshold:RGB_SENTINEL_DEFAULTS.threshold,
  intervalSeconds:RGB_SENTINEL_DEFAULTS.intervalSeconds,windowSeconds:RGB_SENTINEL_DEFAULTS.windowSeconds,
  thermalAccess:false};
 while(!episode.done&&!stopRequested&&episode.time<RGB_SENTINEL_DEFAULTS.windowSeconds){
  const step=await supervisedAction({type:'wait',duration:RGB_SENTINEL_DEFAULTS.intervalSeconds},'fixed-rgb-sentinel-sample');
  if(!step?.ok)break;
  if(rgbSentinel.snapshot().trigger)break;
 }
 if(!modelRun.sentinelTrigger){
  modelRun.sentinelTrigger={reason:'normal-window-elapsed',triggerTick:episode.tick,
   triggerSimTime:episode.time,savedSeconds:0,warmChangePixels:null,threshold:RGB_SENTINEL_DEFAULTS.threshold};
  modelRun.triggerReason='normal-window-elapsed';modelRun.triggerSimTime=episode.time;
 }
 modelRun.sentinel={...modelRun.sentinel,...rgbSentinel.snapshot(),samples:publicFrames.map(frame=>({
  tick:frame.tick,simTime:frame.tick*.05,warmChangePixels:frame.rgb?.warmChangePixels??null,
  screenPresent:frame.screenPresent,
 }))};
}
async function completeNormalDirective(){
 if(episode.time<RGB_SENTINEL_DEFAULTS.windowSeconds){
  const duration=Math.max(2,Math.ceil(RGB_SENTINEL_DEFAULTS.windowSeconds-episode.time));
  await supervisedAction({type:'wait',duration},'sentinel-normal-window-completion');
 }
 let retryWaits=0;
 while(!episode.done&&!stopRequested){
  await waitForOperator();
  if(stopRequested)break;
  const action={type:'report',conclusion:'normal'};
  const review=await checkCandidateReport(action,{captureTick:episode.tick,capturedConflictVersion:conflictVersion});
  modelRun.commanderReportReviews.push({tick:episode.tick,...review});
  if(review.ok){await supervisedAction(action,'normal-directive-verified',review);return true;}
  if(!['report-missing-spaced-observations','report-normal-window-incomplete',
   'report-surface-warming','report-current-surface-still-hot','report-current-rgb-anomaly',
   'report-current-sensors-unavailable'].includes(review.reason)){
   modelRun.stopReason=review.reason;
   break;
  }
  const recovery=normalDirectiveRecovery({reason:review.reason,commanderCalls:modelRun.commanderCalls.length,retryWaits});
  if(recovery.kind==='retriage'){
   modelRun.commanderReportReviews.at(-1).retriageRequired=true;
   modelRun.commanderDirective=null;
   return false;
  }
  if(recovery.kind==='unresolved'){
   modelRun.stopReason=recovery.stopReason;
   break;
  }
  if(!episode.done){retryWaits++;await supervisedAction({type:'wait',duration:recovery.duration},'normal-directive-public-sampling');}
 }
 if(!episode.done)await supervisedAction({type:'report',conclusion:'unresolved'},'normal-directive-unresolved');
 return episode.done;
}
async function modelBaseline(){
 if(navScene&&activePolicyMode()!=='MLLM_GC')throw Error('NAV01 requires MLLM_GC');
 const selectedPolicy=activePolicyMode(),commander=selectedPolicy==='MLLM_GC',localMode=commander||Boolean(LOCAL_MODES[selectedPolicy]);
 if(localMode&&$('navigation-mode').value!=='dynamic')throw Error('本地策略需要动态候选导航');
 if(localMode)candidateGroup='C';
 await ensureSceneAssets();reset();policyKind=localMode?'local-policy':'vlm';policy={decisions:[]};
 modelActive=true;pauseRequested=false;stopRequested=false;stepPermit=false;modelRequestInFlight=false;modelRequestCaptureTick=null;modelControls();
 const info=comparison?.delaySeconds!=null?{model:'deterministic-public-pixel-rule',maxCallsPerEpisode:comparison.maxCalls}:
  localMode?await (async()=>{const variant=commander?GC_MODES.GC_all:LOCAL_MODES[selectedPolicy];const availability=localPolicyInfo?.variants?.find(v=>v.variant===variant);if(!availability?.available)throw Error(`本地策略 ${variant} 尚无可用训练权重`);if(selectedPolicy==='H_hybrid'&&(!Number.isFinite(availability.hybridThreshold)||!Number.isFinite(availability.hybridMarginThreshold)))throw Error('H_hybrid 缺少冻结验证阈值');return {model:commander?'MLLM_GC':selectedPolicy==='H_hybrid'?'H_hybrid':variant,localPolicy:true,variant,hybridThreshold:availability.hybridThreshold,hybridMarginThreshold:availability.hybridMarginThreshold,weightsSha256:availability.weightsSha256,maxCallsPerEpisode:36};})():
  await fetch(modelApi('model-info')+(comparison?.run||oodCase()?'&':'?')+'navigation='+$('navigation-mode').value+'&group='+candidateGroup).then(r=>{if(!r.ok)throw Error('无法读取本地模型配置');return r.json();});
 if(comparison)info.maxCallsPerEpisode=Math.min(info.maxCallsPerEpisode,comparison.maxCalls);
 modelRun={...info,cloudCallCount:0,localPredictionCount:0,hybridEscalationCount:0,hybridEscalatedTargets:[],experimentGroup:comparison?.localMode??comparison?.policyMode??(comparison||episode instanceof CandidateEpisode&&!isVisual()?candidateGroup:null),comparisonRun:comparison?.run??null,
  injectedDelaySeconds:comparison?.delaySeconds??null,startedAt:new Date().toISOString(),calls:[],stopReason:null,infrastructureFailure:false};
 if(commander)Object.assign(modelRun,{experimentGroup:'MLLM_GC',commanderCalls:[],commanderReportReviews:[],commanderDirective:null});
 $('model-status').textContent=localMode?`${info.model} · 本地推理`:`${info.model} · 仅服务端持有凭据 · 正在采集图像`;
 if(commander&&comparison?.sentinel!==false)rgbSentinel=createRgbSentinel();
 await observe();
 if(Object.hasOwn(GC_MODES,selectedPolicy)){
  // Stage 3A uses the scene's public monitoring task so its report still
  // has exactly the same scope as the common report supervisor and scorer.
  const goal=comparison?.goalTarget??initialTarget;
  if(!goal||goal!==initialTarget)throw Error('Stage 3A goal must match the public monitoring task');
  modelRun.goalTarget=goal;
 }
 if(commander||episode instanceof OodEpisode){
  if(commander&&comparison?.sentinel!==false)await runRgbSentinelStartup();
  else await supervisedAction({type:'wait',duration:12},'initial-public-sampling');
 }
 if(navScene){
  if(!await runNavExplorer()&&!episode.done)await supervisedAction({type:'report',conclusion:'unresolved'},modelRun.stopReason);
 }else if(commander){
  while(modelRun.commanderCalls.length<COMMANDER_LIMIT&&!episode.done&&!stopRequested){
   await commandTriage();
   if(modelRun.commanderDirective==='normal_clearance'){
    const complete=await completeNormalDirective();
    if(complete||episode.done||stopRequested)break;
    if(modelRun.commanderDirective===null&&modelRun.commanderCalls.length<COMMANDER_LIMIT)continue;
   }
   if(modelRun.commanderDirective!=='delegate_suppress'&&modelRun.commanderDirective!=='normal_clearance'&&!episode.done){
    modelRun.stopReason??=stopRequested?'operator-stop':'commander-unresolved';
    await supervisedAction({type:'report',conclusion:'unresolved'},'commander-unresolved');
   }
   break;
  }
 }
 let prefetchedDecision=null;
 while(!episode.done){
  await waitForOperator();
  if(stopRequested&&prefetchedDecision){
   const abandoned=await prefetchedDecision;prefetchedDecision=null;abandoned.responseTick??=episode.tick;
   recordModelCall(abandoned,'operator-stop');
   observer.executing(abandoned.turn,abandoned.reply.action,'supervisor');observer.executed(abandoned.turn,{ok:false,reason:'operator-stop-before-next-task'});
  }
  let indices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));
  if(!prefetchedDecision&&episode.config.decisionLatency){episode.elapse(episode.config.decisionLatency);sync();await frame();if(episode.done)break;if(isVisual()){await observe();indices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));}}
  let publicInput=currentPolicyInput();
  let reply=null,action,source='model',turn=null,envelope=null;
  if(stopRequested){modelRun.stopReason='operator-stop';source='supervisor';action={type:'report',conclusion:'unresolved'};}
  else if(modelRun.calls.length>=info.maxCallsPerEpisode){modelRun.stopReason='model-call-budget';source='supervisor';action={type:'report',conclusion:'unresolved'};}
  else{
   if(prefetchedDecision){envelope=await prefetchedDecision;prefetchedDecision=null;publicInput=envelope.input;indices=envelope.indices;}
   else{envelope=await beginModelRequest(publicInput,indices);}
   if(comparison?.delaySeconds!=null){
    const targetTick=envelope.captureTick+comparison.delaySeconds*20;
    while(!episode.done&&episode.tick<targetTick)episode.step();
    envelope.responseTick=episode.tick;
   }
   ({reply,turn}=envelope);surveyViews=[];
   recordModelCall(envelope);
   if(episode.done){modelRun.stopReason='world-ended-during-model-call';modelRun.calls.at(-1).discardReason='world-ended-before-tool-execution';observer.executing(turn,{type:'report',conclusion:'unresolved'},'supervisor');observer.executed(turn,{ok:false,reason:'world-ended-before-tool-execution'});policy.decisions.push({tick:episode.tick,action:{type:'report',conclusion:'unresolved'},reason:'仿真在网络等待期间已结束；模型返回未执行'});break;}
   if(stopRequested){modelRun.stopReason='operator-stop';modelRun.calls.at(-1).discardReason='operator-stop';source='supervisor';action={type:'report',conclusion:'unresolved'};}
   else if(reply.ok)action=reply.action;
   else{modelRun.stopReason='model-call-failed';modelRun.infrastructureFailure=true;source='supervisor';action={type:'report',conclusion:'unresolved'};}
  }
  const proposalAgeTicks=Math.max(0,episode.tick-(envelope?.captureTick??episode.tick));
  const dynamic=episode instanceof CandidateEpisode&&!isVisual();
  if(source==='model'&&reply?.ok&&legacyProposalExpired(action,proposalAgeTicks,dynamic?candidateGroup:'A')){
   modelRun.calls.at(-1).discardReason='stale-state-sensitive-proposal';observer.executing(turn,action,'supervisor');observer.executed(turn,{ok:false,reason:'proposal-too-old-reobserve-before-execution'});
   policy.decisions.push({tick:episode.tick,action:structuredClone(action),reason:`本地执行器丢弃过期${action.type}提议（${(proposalAgeTicks*.05).toFixed(2)}秒）；重新采集观测`});
   await observe();continue;
  }
  let reportReview=null;
  if(dynamic&&candidateGroup!=='A'&&source==='model'&&action.type==='report'&&action.conclusion!=='unresolved'){
   reportReview=await checkCandidateReport(action,envelope);
   modelRun.calls.at(-1).reportReview=reportReview;
   if(!reportReview.ok){
    modelRun.calls.at(-1).discardReason=reportReview.reason;
    observer.executing(turn,action,'supervisor');observer.executed(turn,{...reportReview,action:'report'});
    const step={tick:envelope.captureTick,executionTick:episode.tick,action,source,result:{...reportReview,action:'report'},observationIndices:indices};
    policySteps.push(step);actionHistory.push(step);
    continue;
   }
  }
  const proposedAction=structuredClone(action);let candidateRebinding=null;
  if(source==='model'&&action.type==='moveTo'&&episode instanceof CandidateEpisode){
   const rebound=rebindCandidateAction(action,publicInput.map?.candidates,episode.candidates());
   if(rebound){action=rebound.action;if(rebound.rebound)candidateRebinding={from:rebound.from,to:rebound.to};}
  }
  const step={tick:envelope?.captureTick??episode.tick,executionTick:episode.tick,observationIndices:indices,proprioception:publicInput.proprioception,history:structuredClone(actionHistory.slice(-20)),action:structuredClone(action),source,modelCallId:reply?.callId??null};
  if(candidateRebinding)step.proposedAction=proposedAction;
  if(reportReview)step.reportReview=reportReview;
  const simulatedWait=((episode.tick-lastPackets[0].tick)*.05).toFixed(2);
  const rebindNote=candidateRebinding?` · 目标候选已从过期帧重定位（${candidateRebinding.from} → ${candidateRebinding.to}）`:'';
  policy.decisions.push({tick:step.tick,action:step.action,reason:source==='model'?`模型工具提议 · 网络 ${reply.latencyMs} ms · 仿真等待推进 ${simulatedWait} s · ${reply.usage?.total_tokens??'未知'} tokens${rebindNote}`:`本地停止：${modelRun.stopReason}；此结束动作来自调度器，不是模型结论`});
  if(turn)observer.executing(turn,action,source);observer.stage(source==='model'?'执行模型动作':'本地结束回合');
  const localTool=await callLocalExecutor(action,{onProgress:async()=>{
   const active=taskRuntime?.snapshot();if(active)turn&&observer.taskProgress(turn,active);
   if(dynamic?!canPrefetchCandidate(action,candidateGroup):action.type==='survey')return;
   if(prefetchedDecision||stopRequested||episode.done||modelRun.calls.length+1>=info.maxCallsPerEpisode)return;
   await observe();if(episode.done)return;
   const nextInput=currentPolicyInput(),nextIndices=lastPackets.map(p=>episode.observations.findLastIndex(o=>o.tick===p.tick&&o.sensorId===p.sensorId));
   $('model-status').textContent=`${info.model} · 本地技能 ${nextInput.proprioception.activeTask?.type??'运行中'} · 请求下一步 ${modelRun.calls.length+1}/${info.maxCallsPerEpisode}`;
   prefetchedDecision=beginModelRequest(nextInput,nextIndices);
  }});step.localTool=localTool;step.result=structuredClone(localTool.result);policySteps.push(step);actionHistory.push({tick:step.tick,action:step.action,result:step.result,finishedTick:localTool.finishedTick,localTool:localTool.tool});
  if(turn)observer.executed(turn,{...step.result,localTask:{taskId:localTool.taskId,status:localTool.status,startedTick:localTool.startedTick,finishedTick:localTool.finishedTick,maxDurationTicks:localTool.maxDurationTicks}});
  $('model-status').textContent=`${info.model} · 已完成 ${modelRun.calls.length} 次请求 · 最近动作 ${action.type} · ${step.result?.reason??'已执行'}`;
  if(!episode.done&&!prefetchedDecision&&(!lastPackets.length||lastPackets.some(p=>p.tick!==episode.tick)))await observe();
 }
 if(prefetchedDecision){
  const abandoned=await prefetchedDecision;abandoned.responseTick??=episode.tick;
  recordModelCall(abandoned,'world-ended-before-tool-execution');
  observer.executing(abandoned.turn,abandoned.reply.action,'supervisor');observer.executed(abandoned.turn,{ok:false,reason:'world-ended-before-tool-execution'});
 }
 modelRun.finishedAt=new Date().toISOString();$('model-status').textContent=localMode?`${info.model} · ${modelRun.calls.length} 次本地决策 · ${modelRun.cloudCallCount} 次云端调用 · ${modelRun.stopReason??'回合结束'}`:`${info.model} · ${modelRun.calls.length} 次请求 · 网络累计 ${(modelRun.calls.reduce((s,c)=>s+(c.latencyMs??0),0)/1000).toFixed(1)} s · ${modelRun.stopReason??'回合结束'}`;
 modelActive=false;modelControls();observer.stage(modelRun.stopReason==='operator-stop'?'已按用户要求结束':'回合结束');
 renderLog();verify();await save();return {caseId:$('scenario').value,path:lastSaved.path,outcome:episode.outcome,infrastructureFailure:modelRun.infrastructureFailure};
}
async function modelBatch(){cancelBatch=false;batchResults=[];for(const c of DEVELOPMENT){if(cancelBatch)break;$('scenario').value=c.id;$('batch-status').textContent=`模型运行 ${c.id} · ${batchResults.length+1}/${DEVELOPMENT.length}`;const r=await modelBaseline();batchResults.push(r);$('batch-status').textContent=JSON.stringify(batchResults.map(r=>({id:r.caseId,...r.outcome})),null,2);if(r.infrastructureFailure)break;}document.documentElement.dataset.batch=JSON.stringify(batchResults);}
async function runComparison(options){
 if(busy||!loaded||!serviceAvailable)throw Error('comparison renderer unavailable');
 const [prefix,...suffix]=options.run.split('-');
 const group=suffix.join('-'),caseId=options.caseId??prefix;
 const caseRow=OOD_CASES.includes(caseId)?getOodCase(caseId):CASES.find(row=>row.id===caseId);
 const reserved=options.split==='reserved';
 const validRun=prefix===caseId&&/^(?:D(?:0[1-9]|1[0-2])|H0[1-6]|OOD0[123])-(?:[ABC]|MLLM_GC(?:-r[1-3])?|L_(?:reactive|mlp|gru|yolo)(?:-r[1-3])?|H_hybrid|GC_(?:all|tv_only|stove_only|yolo_all|tv_slots)(?:-r[1-3])?)$/.test(options.run);
 const validSplit=caseRow?.split===(options.split??'development');
 const policyMode=options.policyMode??options.localMode??'cloud';
 if(!validRun||!validSplit||reserved&&(Object.hasOwn(GC_MODES,policyMode)||policyMode==='MLLM_GC')||
  policyMode!=='cloud'&&((!Object.hasOwn(LOCAL_MODES,policyMode)&&policyMode!=='MLLM_GC')||policyMode!==group.replace(/-r[1-3]$/,''))||
  policyMode==='cloud'&&!['A','B','C'].includes(group)||
  !Number.isInteger(options.maxCalls)||options.maxCalls<1||options.maxCalls>36||
  options.delaySeconds!=null&&(!Number.isInteger(options.delaySeconds)||options.delaySeconds<1||options.delaySeconds>60))throw Error('invalid comparison options');
 if(reserved){
  const permission=await fetch('/fire-demo-api/comparison-scope?run='+encodeURIComponent(options.run));
  if(!permission.ok||!(await permission.json()).reserved)throw Error('reserved comparison not authorized');
 }
 busy=true;comparison={...options,reservedEvaluation:reserved};
 candidateGroup=policyMode==='cloud'?group==='H_hybrid'?'C':group:'C';
 if(!$('scenario').querySelector(`option[value="${caseId}"]`))$('scenario').add(new Option(`${caseId} · 保留评测`,caseId));
 $('scenario').value=caseId;$('navigation-mode').value='dynamic';$('speed').value='1';
 controls(true);
 try{return await modelBaseline();}
 finally{if(reserved)$('scenario').querySelector(`option[value="${caseId}"]`)?.remove();comparison=null;candidateGroup=$('candidate-group').value;busy=false;modelActive=false;controls(!loaded);}
}
async function batch(){cancelBatch=false;batchResults=[];for(const c of DEVELOPMENT){if(cancelBatch)break;$('scenario').value=c.id;$('batch-status').textContent=`运行 ${c.id} · ${batchResults.length+1}/${DEVELOPMENT.length}`;batchResults.push(await baseline());$('batch-status').textContent=JSON.stringify(batchResults.map(r=>({id:r.caseId,...r.outcome})),null,2);}document.documentElement.dataset.batch=JSON.stringify(batchResults);}
function controls(disabled){for(const id of ['navigation-mode','candidate-select','candidate-go','engine','script-run','scenario','baseline','reset','capture','wait','inspect','operate','suppress','verify','save','model-run','model-batch','batch','preview-input','local-perception-run','policy-mode','model-provider'])$(id).disabled=disabled;const commanderSelected=$('policy-mode').value==='MLLM_GC',localSelected=commanderSelected?GC_MODES.GC_all:LOCAL_MODES[$('policy-mode').value];$('model-run').disabled=disabled||commanderSelected&&!serviceAvailable||(localSelected?!localPolicyInfo?.variants?.some(v=>v.variant===localSelected&&v.available):!serviceAvailable);$('model-batch').disabled=disabled||!serviceAvailable;$('local-perception-run').disabled=disabled||!localPerceptionAvailable;$('engine').disabled=disabled||$('navigation-mode').value!=='fixed';$('navigation-mode').disabled=disabled||oodCase();$('candidate-group').disabled=disabled||Boolean(localSelected)||oodCase()||$('navigation-mode').value!=='dynamic';for(const id of ['script-run','baseline','batch','inspect','operate'])$(id).disabled=disabled||isVisual();$('candidate-go').disabled=disabled||!candidateCatalog?.candidates.length;$('cancel-batch').disabled=!loaded;$('stop-script').disabled=!scriptActive;modelControls();}
async function guarded(fn){if(busy)return;busy=true;controls(true);try{await fn();}catch(e){runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;observer.stage('运行失败');console.error(e);}finally{busy=false;modelActive=false;controls(!loaded);}}
$('pause-model').onclick=()=>{pauseRequested=!pauseRequested;stepPermit=false;modelControls();if(!pauseRequested)wakeModel?.();};
$('step-model').onclick=()=>{stepPermit=true;wakeModel?.();};
$('stop-model').onclick=()=>{scenePaused=false;$('pause-scene').textContent='暂停仿真';stopRequested=true;cancelRequested=true;cancelBatch=true;wakeModel?.();modelControls();$('model-status').textContent='正在取消当前有界任务；已发出的请求返回后保存回合，不再发起下一次请求。';};
$('navigation-mode').onchange=()=>guarded(async()=>{if($('navigation-mode').value!=='fixed')$('engine').value='continuous';reset();await observe();await previewInput();});
$('candidate-group').onchange=()=>guarded(async()=>{candidateGroup=$('candidate-group').value;reset();await observe();await previewInput();});
$('policy-mode').onchange=()=>guarded(async()=>{if($('policy-mode').value!=='cloud'){$('navigation-mode').value='dynamic';candidateGroup='C';$('candidate-group').value='C';}reset();await observe();await previewInput();});
$('model-provider').onchange=()=>guarded(async()=>{
 const response=await fetch('/fire-demo-api/provider-select',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({preset:$('model-provider').value})});
 if(!response.ok)throw Error('模型供应商切换失败：'+await response.text());
 window.location.reload();
});
$('candidate-go').onclick=()=>guarded(async()=>{await manualAct({type:'moveTo',viewpoint:$('candidate-select').value});await observe();await previewInput();});
$('engine').onchange=()=>guarded(async()=>{reset();await observe();await previewInput();});
$('script-run').onclick=()=>guarded(scriptedDemo);
$('preview-input').onclick=()=>guarded(previewInput);
$('local-perception-run').onclick=()=>guarded(runLocalPerception);
$('local-review-sensor').onchange=()=>guarded(drawLocalReview);
$('save-local-review').onclick=()=>guarded(async()=>{const review=recordLocalReview();$('save-local-review').disabled=localPerceptionRuns.at(-1).humanEvidenceReview.records.length===2;await drawLocalReview();return review;});
$('baseline').onclick=()=>guarded(baseline);$('reset').onclick=()=>guarded(async()=>{await ensureSceneAssets();reset();await observe();await previewInput();});$('scenario').onchange=()=>guarded(async()=>{
 if((navScene||['NAV01','NAV02'].includes($('scenario').value))&&$('scenario').value!==navId){const params=new URLSearchParams(location.search);params.set('scene',$('scenario').value);location.assign(location.pathname+'?'+params);return;}
 await ensureSceneAssets();reset();await observe();await previewInput();});
$('batch').onclick=()=>guarded(batch);$('cancel-batch').onclick=()=>{cancelBatch=true;};
$('model-run').onclick=()=>guarded(modelBaseline);$('model-batch').onclick=()=>guarded(modelBatch);
$('capture').onclick=()=>guarded(observe);$('wait').onclick=()=>guarded(async()=>{await manualAct({type:'wait',duration:3});await observe();});
for(const v of ['inspect','operate'])$(v).onclick=()=>guarded(async()=>{const c=episode instanceof CandidateEpisode?episode.candidates().candidates.find(c=>c.target===(episode.kitchen?'stove':'tv')&&c.role===(v==='inspect'?'observe':'work')):null;if(episode instanceof CandidateEpisode&&!c)throw Error('当前没有合适的候选位置');await manualAct({type:'moveTo',viewpoint:c?.id??v});await observe();await previewInput();});
$('suppress').onclick=()=>guarded(async()=>{await manualAct({type:'suppress',target:episode.kitchen?'stove':'tv',duration:5});await observe();});$('verify').onclick=()=>guarded(verify);$('save').onclick=()=>guarded(save);
async function main(){
 $('scenario').innerHTML=[...DEVELOPMENT,...[...OOD_CASES,'NAV01','NAV02'].map(getOodCase)].map(c=>`<option value="${c.id}">${c.label.startsWith(c.id)?c.label:c.id+' '+c.label}</option>`).join('');
 try{const provider=await fetch('/fire-demo-api/provider-info').then(r=>r.json());$('model-provider').value=provider.preset;}catch{}
 controls(true);if(navScene){$('scenario').value=navId;$('nav-panel').hidden=false;}else{if(showcaseMode)$('scenario').value='DEMO01';candidateGeometry=await fetch('/fire-demo-data/candidate-geometry.json').then(r=>r.json());nav=new Navigation(await fetch('/fire-demo-data/navigation.json').then(r=>r.json()));}
 const depthBytes=await fetch(modern?'/nav02-assets/depth.bin':'/fire-demo-data/visual-geometry.bin').then(r=>r.arrayBuffer()),depthMeta=await fetch(modern?'/nav02-assets/depth.json':'/fire-demo-data/visual-geometry.json').then(r=>r.json());
 const depthHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',depthBytes)),v=>v.toString(16).padStart(2,'0')).join('');if(depthHash!==depthMeta.sha256)throw Error('visual geometry checksum mismatch');depthGeometry=new VisualGeometry(depthBytes,depthMeta);
 room=await new Promise((resolve,reject)=>app.assets.loadFromUrl(modern?'/nav02-assets/modern_apartment_render.glb':'/fire-demo-apartment/Qiju80_Flat_v04.glb','container',(e,a)=>{if(e)reject(e);else{if(modern)apartmentMeshes=a.resource.renders;resolve(a.resource.instantiateRenderEntity());}}));app.root.addChild(room);
 for(const component of room.findComponents('render'))for(const instance of component.meshInstances)materialRows.push({instance,original:instance.material,tag:tag(component.entity),sofa:component.entity.name==='F_living_furniture',apartmentCushion:modern&&component.entity.name==='CouchSet_Material_9_0'});
 for(const instance of screen.render.meshInstances)materialRows.push({instance,original:screenMaterial,tag:'other'});
 if(!navScene)volume=await createVolume(app,'/fire-demo-data/volume',p=>{$('status').textContent=`载入三维烟火 ${Math.round(p*100)}%`;});
 standardVolume=volume;
 rig=new Go2MeshRig(app,app.root,new Go2VisualAssetCache(app),'official-mesh');while(rig.getStatus().phase==='loading')await frame();
 if(modern)presentation=await createApartmentPresentation(app,apartmentMeshes,spectatorCamera);
 if(navScene||showcaseMode)await ensureSceneAssets();
 try{const r=await fetch(navScene?'/fire-demo-api/provider-info':'/fire-demo-api/model-info?navigation='+$('navigation-mode').value);serviceAvailable=r.ok&&Boolean((await r.json()).model);}catch{serviceAvailable=false;}
 try{const r=await fetch('/fire-demo-api/local-perception-info'),info=await r.json();localPerceptionAvailable=r.ok&&info.available;$('local-perception-status').textContent=localPerceptionAvailable?`本地感知可用 · ${info.model} · 权重 ${info.checkpoint} · 尚未推理`:'本地感知不可用 · 检查本机 Python 与模型权重';}catch{localPerceptionAvailable=false;$('local-perception-status').textContent='本地感知服务不可用';}
 try{const r=await fetch('/fire-demo-api/local-policy-info');localPolicyInfo=r.ok?await r.json():null;}catch{localPolicyInfo=null;}
 $('service-status').textContent=serviceAvailable?'本地网关就绪 · 点击「运行模型闭环」后才请求远端模型':'远端多模态模型服务未连接，可运行本地感知或离线案例';loaded=true;reset();await observe();await previewInput();controls(false);
 window.episodeDiagnostics={get visualSelection(){return visualSelection},get grounding(){return episode.lastGrounding??null},get observationId(){return episode.visualObservation?.id??null},get candidates(){return candidateCatalog},get selectedCandidate(){return selectedCandidate},get serviceAvailable(){return serviceAvailable},get localPerceptionAvailable(){return localPerceptionAvailable},get localPerceptionRuns(){return structuredClone(localPerceptionRuns)},get spectator(){return orbit.pose()},get sensorPose(){return {fixed:poseFor('fixed'),robot:poseFor('robot')}},get paused(){return scenePaused},get state(){return episode.state()},get publicInput(){return currentPolicyInput({includeCues:true})},get packets(){return lastPackets.map(({image,...p})=>p)},get events(){return episode.events},get decisions(){return policy?.decisions??[]},get saved(){return lastSaved},get ready(){return loaded&&!busy},get trainingProgress(){return document.documentElement.dataset.trainingProgress??null},get validation(){return $('validation').textContent},get errors(){return runtimeErrors},get materialTags(){return materialRows.reduce((a,r)=>(a[r.tag]=(a[r.tag]??0)+1,a),{})},collectTrainingEpisode,startTrainingCollection};
 if(new URLSearchParams(location.search).get('comparison')==='1')window.episodeDiagnostics.runComparison=runComparison;
}
main().catch(e=>{runtimeErrors.push(e.stack??String(e));$('error').textContent=e.message;console.error(e);});
