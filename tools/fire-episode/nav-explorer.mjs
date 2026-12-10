import {scanHit,VIEWS} from './online-mapper.mjs';

// Renderer supplies synchronized public images and ranges. The explorer has no
// access to the collision mesh, the authored source location, or room labels.
export async function exploreFromAlarm({episode,alarm,acquire,decide,act,notify,drawMap,stopped,packPackets,canHandoff=()=>true,maxCalls=8,initialHistory=[]}){
 const history=[...initialHistory],calls=[];
 let mappedFire=null;
 if(!alarm)return {reason:'no-fixed-rgb-alarm',calls};
 while(!episode.done&&!stopped()){
  const views=new Map();
  for(const view of VIEWS){
   const frame=await acquire(view);
   episode.integrate(frame.scan);
   const fire=episode.nav.detectAndMapFire({rgbPixels:frame.rgb,thermalPixels:frame.thermal,depthScan:frame.scan,width:frame.width,height:frame.height});
   views.set(view,frame);
   if(fire.found){
    episode.mapTarget(fire.anchor);
    mappedFire={...fire,view,tick:episode.tick,pose:episode.proprioception().robot};
   }
   if(mappedFire&&canHandoff()){
    drawMap();notify('机载 RGB、热像与深度已将火源写入在线地图，移交本地执行器。');
    return {calls,handoff:mappedFire};
   }
  }
  drawMap();
  if(mappedFire){
   if(history.at(-1)?.receipt!=='fire-mapped-need-closer-approach')history.push({receipt:'fire-mapped-need-closer-approach',view:mappedFire.view,point:mappedFire.uv});
   notify('机载已标出火源，但附近尚无可达作业点，由 MLLM 继续引导绕障靠近。');
  }
  if(calls.length>=maxCalls)return {reason:'navigation-budget',calls};
  const captureTick=episode.tick;
  const packets=packPackets?await packPackets({alarm,views,tick:captureTick}):[alarm,...VIEWS.map(view=>({sensorId:view,tick:captureTick,image:views.get(view).image}))];
  const reply=await decide({episodeId:episode.id,history,packets});
  const record={captureTick,latencyMs:reply.latencyMs,callId:reply.callId,usage:reply.usage,action:reply.action,from:[...episode.robot]};
  calls.push(record);
  if(!reply.ok||!reply.action){
   if(reply.error==='invalid navigation directive'){
    record.receipt='invalid-point-format';history.push({receipt:record.receipt});
    notify('导航格式无效，原地重新观察并请求规范坐标。');continue;
   }
   return {calls,reason:reply.error??'invalid-navigation-response'};
  }
  const a=reply.action;
  notify(a.thought+' · '+a.directive+' '+(a.view??'')+' '+JSON.stringify(a.point??a.yawDeltaDeg??''));
  if(a.directive==='unresolved')return {calls,reason:'commander-unresolved'};
  if(a.directive==='turn_only')record.receipt=(await act({type:'nav-turn',degrees:a.yawDeltaDeg})).reason;
  else{
   const hit=scanHit(views.get(a.view).scan,a.point);
   if(!hit.hit)record.receipt='depth-out-of-range';
   else if((views.get(a.view).scan.floorRange?hit.position[1]<views.get(a.view).scan.floorRange[0]||hit.position[1]>views.get(a.view).scan.floorRange[1]:Math.abs(hit.position[1])>.07))record.receipt='not-floor';
   else record.receipt=(await act({type:'nav-checkpoint',to:[hit.position[0],hit.position[2]]})).reason;
  }
  record.to=[...episode.robot];history.push({receipt:record.receipt,view:a.view,point:a.point});notify(record.receipt);
 }
 return {calls,reason:'navigation-ended'};
}

