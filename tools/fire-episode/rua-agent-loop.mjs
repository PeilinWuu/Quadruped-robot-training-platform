import {inspectPixel,scanHit,snapFloorPixel,VIEWS} from './online-mapper.mjs';

// Flexible multi-turn RUA agent loop (OpenRUA / Fast-RUA / SuperNav-1.5 style):
// - No rigid 8-call cutoff (bounded by episode duration & safety cap)
// - True multi-turn conversation memory + live online map with visited breadcrumb trail
// - Floor pixel snapping prevents wasting turns on 2cm jamb grazes
// - Fast-path local handoff when fire is mapped & work pose is ready; seamless return to MLLM on obstacle
export async function runRuaAgentLoop({
 episode,alarm,acquire,decide,act,notify,drawMap,stopped,
 packPackets,canHandoff=()=>true,engageLocalSuppression,maxTurns=24,
}){
 const turns=[],calls=[];
 let mappedFire=null,viewMode='quad';
 if(!alarm)return {reason:'no-fixed-rgb-alarm',calls};

 while(!episode.done&&!stopped()){
  const views=new Map();
  for(const view of VIEWS){
   const frame=await acquire(view);
   episode.integrate(frame.scan);
   const fire=episode.nav.detectAndMapFire({
    rgbPixels:frame.rgb,thermalPixels:frame.thermal,depthScan:frame.scan,
    width:frame.width,height:frame.height,
   });
   views.set(view,frame);
   if(fire.found){
    episode.mapTarget(fire.anchor);
    mappedFire={...fire,view,tick:episode.tick,pose:episode.proprioception().robot};
   }
  }
  drawMap();

  // Fast Path: once onboard sensors map the fire AND a reachable work pose exists on the online map,
  // engage local high-frequency suppression immediately without extra cloud latency.
  // If local suppression cannot reach/complete, return control seamlessly to the MLLM loop!
  if(mappedFire&&canHandoff()){
   notify('机载 RGB、热像与深度已将火源写入在线地图，移交本地执行器。');
   if(!engageLocalSuppression)return {calls,handoff:mappedFire};
   const res=await engageLocalSuppression(mappedFire);
   if(res.done)return {calls,handoff:mappedFire,completed:true};
   turns.push({
    assistant:JSON.stringify({thought:'尝试本地接管灭火',tool:'engage_local_suppression',args:{target:'visual_target_1'}}),
    feedback:`本地接管未完成（原因：${res.reason}），控制权已交还给你，请结合最新画面与在线地图继续决策。`,
   });
   notify(`本地接管受阻（${res.reason}），控制权交还 MLLM 继续绕障。`);
  }

  if(calls.length>=maxTurns)return {reason:'rua-safety-cap',calls};
  const captureTick=episode.tick;
  const packets=await packPackets({alarm,views,tick:captureTick,mode:viewMode});
  viewMode='quad';

  const reply=await decide({
   episodeId:episode.id,
   packets,
   turns:turns.slice(-6),
   state:{
    simTime:episode.time,
    step:calls.length,
    fireMapped:Boolean(mappedFire),
    workPoseReady:Boolean(mappedFire&&canHandoff()),
    survivorCount:episode.nav.survivors?.length??0,
   },
  });
  const record={captureTick,latencyMs:reply.latencyMs,callId:reply.callId,usage:reply.usage,action:reply.action,from:[...episode.robot]};
  calls.push(record);
  if(!reply.ok||!reply.action){
   turns.push({assistant:'(invalid response)',feedback:`上轮输出解析失败（${reply.error??'invalid-json'}），请按工具格式重新输出单个 JSON。`});
   notify(`格式解析失败（${reply.error??'invalid'}），自动重规划。`);
   continue;
  }

  const {thought,tool,args}=reply.action;
  const assistantText=JSON.stringify(reply.action);
  notify(`${thought} · ${tool} ${JSON.stringify(args)}`);

  let feedback='';
  if(tool==='finish_mission'){
   if(args.conclusion==='unresolved')return {calls,reason:'rua-unresolved'};
   feedback=`尚不可直接宣告 ${args.conclusion}（需先完成现场处置与公开热像复核），请继续执行。`;
  }else if(tool==='observe_surroundings'){
   viewMode=args.mode==='hd_front'?'hd_front':'quad';
   feedback=`已切换下一轮观测模式为 ${viewMode}。`;
  }else if(tool==='turn_in_place'){
   const res=await act({type:'nav-turn',degrees:args.yawDeltaDeg});
   record.receipt=res.reason;
   feedback=`已执行原地转向 ${args.yawDeltaDeg}°，结果：${res.reason}。`;
  }else if(tool==='inspect_3d_point'){
   const f=views.get(args.view);
   const info=inspectPixel({rgbPixels:f.rgb,thermalPixels:f.thermal,depthScan:f.scan,uv:args.point,width:f.width,height:f.height});
   record.receipt='inspected';
   feedback=`3D 测量结果（${args.view} ${JSON.stringify(args.point)}）：${JSON.stringify(info)}。`;
  }else if(tool==='mark_survivor'){
   const f=views.get(args.view);
   const h=scanHit(f.scan,args.point);
   if(h.hit){
    episode.nav.markSurvivor(h.position,args.note);drawMap();
    record.receipt='survivor-marked';
    feedback=`已在在线地图标记被困人员位置 ${JSON.stringify(h.position.map(v=>+v.toFixed(2)))} 并划为禁喷区。`;
   }else{
    record.receipt='depth-out-of-range';
    feedback='该像素超出深度有效量程，未能标记人员，请靠近后再标记。';
   }
  }else if(tool==='engage_local_suppression'){
   if(!mappedFire){
    record.receipt='no-mapped-fire';
    feedback='在线地图尚未建出火源，请先导航靠近使机载热像看到火源。';
   }else if(!canHandoff()){
    record.receipt='fire-mapped-need-closer-approach';
    feedback='火源已入图，但周围 0.8~1.6m 尚无已探索可达作业点，请避开障碍物继续靠近火源。';
   }else if(!engageLocalSuppression){
    return {calls,handoff:mappedFire};
   }else{
    const res=await engageLocalSuppression(mappedFire);
    if(res.done)return {calls,handoff:mappedFire,completed:true};
    record.receipt=res.reason;
    feedback=`本地灭火未完成（${res.reason}），请结合最新画面重新靠近。`;
   }
  }else if(tool==='navigate_to_pixel'){
   const f=views.get(args.view);
   const hit=snapFloorPixel(f.scan,args.point);
   if(!hit.hit){
    record.receipt='depth-out-of-range';
    feedback=`所选点超出 4.5m 深度量程，请选更近的可见地板。`;
   }else if(Math.abs(hit.position[1])>.08){
    record.receipt='not-floor';
    feedback=`所选点及其邻域均为障碍物（高度 ${hit.position[1].toFixed(2)}m），请选地面空白处。`;
   }else{
    const res=await act({type:'nav-checkpoint',to:[hit.position[0],hit.position[2]]});
    record.receipt=res.reason;
    const moved=Math.hypot(episode.robot[0]-record.from[0],episode.robot[1]-record.from[1]).toFixed(2);
    feedback=`导航执行结果：${res.reason}（移动 ${moved}m${hit.snapped?'，已自动微吸附到最近地板':''}），当前位姿 [${episode.robot[0].toFixed(2)}, ${episode.robot[1].toFixed(2)}]。`;
   }
  }
  record.to=[...episode.robot];
  turns.push({assistant:assistantText,feedback});
  if(record.receipt)notify(record.receipt);
 }
 return {calls,reason:'navigation-ended'};
}
