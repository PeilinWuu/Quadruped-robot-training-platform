import {floorHit,inspectPixel,scanHit,snapFloorPixel,VIEWS} from './online-mapper.mjs';

export function summarizeViewClearance(views,nav){
 const out={};
 const origin=views.get('front').scan.pose.position;
 const from=[origin[0],origin[2]],reachable=nav.reachableFloor(from);
 for(const view of VIEWS){
  const f=views.get(view);
  if(!f?.scan)continue;
  const {width,height,depth,maxRange}=f.scan;
  const depths=[];
  let best=null,seenCount=0,floorCount=0;
  const y0=Math.floor(height*.45),y1=Math.min(height-1,Math.floor(height*.82));
  for(let y=y0;y<=y1;y+=2){
   for(let x=Math.floor(width*.12);x<=Math.floor(width*.88);x+=3){
    const d=depth[y*width+x];
    depths.push(d);
    if(!(d>0&&d<maxRange))continue;
    const uv=[(x+.5)/width,(y+.5)/height],h=scanHit(f.scan,uv);
    const to=[h.position[0],h.position[2]],distance=Math.hypot(to[0]-from[0],to[1]-from[1]);
    if(!h.hit||!floorHit(h.position[1],f.scan.floorRange)||!reachable[nav.index(to)])continue;
    floorCount++;
    if(nav.trail.some(p=>Math.hypot(p[0]-to[0],p[1]-to[1])<.60)){seenCount++;continue;}
    if(distance<.60)continue;
    const frontier=nav.facesFrontier(from,to);
    if(!best||Number(frontier)>Number(best.frontier)||(frontier===best.frontier&&distance>best.distance)){
     best={uv,frontier,distance};
    }
   }
  }
  depths.sort((a,b)=>a-b);
  const p90=depths.length?depths[Math.min(depths.length-1,Math.floor(depths.length*.9))]:0;
  out[view]={openDepthM:+p90.toFixed(1),bestNewFloor:best?.uv??null,
   leadsToVisited:floorCount>0&&seenCount>=floorCount/2,leadsToFrontier:best?.frontier??false};
 }
 return out;
}

// Flexible multi-turn RUA agent loop (OpenRUA / Fast-RUA / SuperNav-1.5 style):
// - No rigid 8-call cutoff (bounded by episode duration & safety cap)
// - True multi-turn conversation memory + live online map with visited breadcrumb trail
// - Floor pixel snapping prevents wasting turns on 2cm jamb grazes
// - Public depth clearance + odometry revisit warning prevent corridor ping-pong
// - Fast-path local handoff when fire is mapped & work pose is ready; seamless return to MLLM on obstacle
export async function runRuaAgentLoop({
 episode,alarm,acquire,decide,act,notify,drawMap,stopped,
 packPackets,canHandoff=()=>true,engageLocalSuppression,maxTurns=24,recoverFloorFailures=false,
}){
 const turns=[],calls=[];
 const bannedViews=new Set();
 let previousFailure=null,repeatedAction=null,repetitions=0,recoveryPending=false;
 let mappedFire=null,viewMode='quad',revisitWarning=null,repeatBlocks=0;
 const inspected=new Set();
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

  const viewClearance=summarizeViewClearance(views,episode.nav);
  const alternatives=Object.entries(viewClearance).filter(([,v])=>!v.leadsToVisited&&v.bestNewFloor)
   .map(([view,v])=>view+' '+JSON.stringify(v.bestNewFloor.map(n=>+n.toFixed(4))));
  const advice='当前 leadsToVisited=false 的可达新地板参考点：'+(alternatives.join('；')||'暂无，请换视角观察')+'。';
  if(revisitWarning&&turns.length)turns.at(-1).feedback+=' '+advice;
  const recoverySample=recoveryPending;
  recoveryPending=false;
  const reply=await decide({
   episodeId:episode.id,
   ...(recoverySample?{recoverySample:true}:{}),
   packets,
   turns:turns.slice(-6),
   state:{
    simTime:episode.time,
    step:calls.length,
    pose:[+episode.robot[0].toFixed(2),+episode.robot[1].toFixed(2)],
    headingDeg:Math.round(((episode.heading*180/Math.PI)%360+360)%360),
    fireMapped:Boolean(mappedFire),
    workPoseReady:Boolean(mappedFire&&canHandoff()),
    survivorCount:episode.nav.survivors?.length??0,
    viewClearance,
    ...(revisitWarning?{revisitWarning}:{}),
   },
  });
  const previousWarning=revisitWarning;
  revisitWarning=null;
  const record={captureTick,latencyMs:reply.latencyMs,callId:reply.callId,usage:reply.usage,action:reply.action,from:[...episode.robot]};
  calls.push(record);
  if(!reply.ok||!reply.action){
   previousFailure=null;repeatedAction=null;repetitions=0;
   turns.push({assistant:'(invalid response)',feedback:`上轮输出解析失败（${reply.error??'invalid-json'}），请按工具格式重新输出单个 JSON。`});
   notify(`格式解析失败（${reply.error??'invalid'}），自动重规划。`);
   continue;
  }

  const {thought,tool,args}=reply.action;
  if(tool!=='navigate_to_pixel'){previousFailure=null;repeatedAction=null;repetitions=0;}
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
   if(res.reason==='turned')bannedViews.clear();
   record.receipt=res.reason;
   feedback=`已执行原地转向 ${args.yawDeltaDeg}°，结果：${res.reason}。`;
  }else if(tool==='inspect_3d_point'){
   const f=views.get(args.view);
   const pixel=args.point.map((v,i)=>{const dim=i?f.scan.height:f.scan.width;return Math.min(dim-1,Math.floor(v*dim));});
   const key=JSON.stringify([f.scan.pose,args.view,pixel]);
   if(inspected.has(key)){
    record.receipt=revisitWarning='repeat-inspect';
    feedback='同位姿同视图的深度像素已经测量，未重复执行。请改选可达的新地板点。';
   }else{
    inspected.add(key);
    const info=inspectPixel({rgbPixels:f.rgb,thermalPixels:f.thermal,depthScan:f.scan,uv:args.point,width:f.width,height:f.height});
    record.receipt='inspected';
    feedback=`3D 测量结果（${args.view} ${JSON.stringify(args.point)}）：${JSON.stringify(info)}。`;
   }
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
   const banned=bannedViews.has(args.view);
   const hit=banned?null:snapFloorPixel(f.scan,args.point);
   if(banned){
    record.receipt='banned-floor-view';
   }else if(!hit.hit){
    record.receipt='depth-out-of-range';
    feedback=`所选点超出 4.5m 深度量程，请选更近的可见地板。`;
   }else if(!floorHit(hit.position[1],f.scan.floorRange)){
    record.receipt='not-floor';
    feedback=`所选点及其邻域均为障碍物（高度 ${hit.position[1].toFixed(2)}m），请选地面空白处。`;
   }else{
    const to=[hit.position[0],hit.position[2]];
    // Snapshot the trail before walking: this step's breadcrumbs are not a revisit.
    const oldTrail=episode.nav.trail.filter(p=>Math.hypot(p[0]-record.from[0],p[1]-record.from[1])>=.60);
    const revisits=p=>oldTrail.some(q=>Math.hypot(q[0]-p[0],q[1]-p[1])<.60);
    const blockReturn=previousWarning==='visited-position'&&alternatives.length>0&&revisits(to);
    const res=blockReturn?{reason:'repeat-return-blocked'}:await act({type:'nav-checkpoint',to});
    record.receipt=res.reason;
    const moved=Math.hypot(episode.robot[0]-record.from[0],episode.robot[1]-record.from[1]);
    let loopNote='';
    if(blockReturn||(moved>=.35&&revisits(episode.robot))){
     revisitWarning='visited-position';
     loopNote=' 距早期轨迹不足 0.60m。'+(blockReturn?'连续折返，未再次执行。':'已回到走过的位置。');
    }
    feedback=`导航执行结果：${res.reason}（移动 ${moved.toFixed(2)}m${hit.snapped?'，已自动微吸附到最近地板':''}），当前位姿 [${episode.robot[0].toFixed(2)}, ${episode.robot[1].toFixed(2)}]。${loopNote}`;
   }
   if(recoverFloorFailures){
    const failed=['not-floor','blocked','depth-out-of-range','banned-floor-view'].includes(record.receipt);
    const moved=episode.robot.some((v,i)=>v!==record.from[i]);
    if(moved)bannedViews.clear();
    if(failed&&!moved&&previousFailure&&(previousFailure.view===args.view||
      Math.hypot(...args.point.map((v,i)=>v-previousFailure.point[i]))<.06)){
     bannedViews.add(args.view);
    }
    previousFailure=failed&&!moved?args:null;
    if(bannedViews.size){
     const options=Object.entries(viewClearance).filter(([view,v])=>!bannedViews.has(view)&&!v.leadsToVisited&&
      v.bestNewFloor&&v.openDepthM>viewClearance[args.view].openDepthM).sort((a,b)=>b[1].openDepthM-a[1].openDepthM);
     feedback+=' 当前位姿禁用视图 '+[...bannedViews].join('/')+'，重复地板导航无效。'+
      (options.length?'更开阔且未访问的可达地板：'+options.map(([view,v])=>view+' '+JSON.stringify(v.bestNewFloor)+' '+v.openDepthM+'m').join('；'):'请先原地转向，再从新视角选择地板。');
    }
    const key=banned?JSON.stringify([args.view,...args.point]):null;
    repetitions=key?(key===repeatedAction?repetitions+1:1):0;
    repeatedAction=key;
    if(repetitions===3)recoveryPending=true;
    if(recoverySample&&repetitions>=4)return {calls,reason:'repeated-banned-navigation'};
   }
  }
  record.to=[...episode.robot];
  turns.push({assistant:assistantText,feedback});
  if(record.receipt)notify(record.receipt);
  repeatBlocks=['repeat-inspect','repeat-return-blocked'].includes(record.receipt)?repeatBlocks+1:0;
  if(repeatBlocks>=2)return {calls,reason:'repeated-tool-without-progress'};
 }
 return {calls,reason:'navigation-ended'};
}
