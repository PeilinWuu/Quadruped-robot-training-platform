import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {OnlineDepthMapper,inspectPixel,simulateDepthScan,snapFloorPixel,viewPose,scanHit} from './online-mapper.mjs';
import {RuaAgentGateway,parseRuaToolCall} from './rua-agent-gateway.mjs';
import {runRuaAgentLoop,summarizeViewClearance} from './rua-agent-loop.mjs';

test('snapFloorPixel rescues a jamb-grazing click onto the nearest valid floor pixel',()=>{
 const pose={position:[0,.5,0],target:[0,.25,1]};
 // Left half x < 0.02 is a vertical jamb; right half is floor y=0.
 const depthGeometry={raycast(o,d){
  const floor=d[1]<0?-o[1]/d[1]:Infinity;
  const hitX=o[0]+d[0]*floor;
  if(hitX<0)return {distance:1.0};
  return floor<4.5?{distance:floor}:null;
 }};
 const scan=simulateDepthScan({pose,width:80,height:45,depthGeometry});
 const snapped=snapFloorPixel(scan,[.52,.8]);
 assert.equal(snapped.hit,true);
 assert.ok(Math.abs(snapped.position[1])<=.08);
 assert.equal(snapped.snapped,true);
});

test('inspectPixel reports public 3D distance, floor flag, and local thermal/warm counts',()=>{
 const width=20,height=20,rgbPixels=new Uint8Array(1600),thermalPixels=new Uint8Array(1600);
 for(let y=8;y<=12;y++)for(let x=8;x<=12;x++){
  const i=(y*width+x)*4;thermalPixels[i]=180;rgbPixels.set([230,110,20,255],i);
 }
 const depthScan={width,height,pose:{position:[0,.5,0],target:[0,.5,1]},fov:65,maxRange:4.5,depth:new Float32Array(400).fill(2.0)};
 const info=inspectPixel({rgbPixels,thermalPixels,depthScan,uv:[.5,.5],width,height});
 assert.equal(info.hit,true);
 assert.ok(Math.abs(info.distance-2)<.05);
 assert.equal(info.isFloor,false);
 assert.equal(info.localHotPixels,25);
 assert.equal(info.localWarmPixels,25);
});

test('RuaAgentGateway parses all seven orthogonal tools and sends multi-turn history with 3 images',async()=>{
 const call={thought:'右门地板可行',tool:'navigate_to_pixel',args:{view:'right',point:[.72,.78]}};
 const body=a=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(a)}}]});
 assert.deepEqual(parseRuaToolCall(body(call)),call);
 assert.equal(parseRuaToolCall(body({thought:'标记人员',tool:'mark_survivor',args:{view:'front',point:[.4,.5],note:'倒地人员'}})).tool,'mark_survivor');
 assert.equal(parseRuaToolCall(body({thought:'测距',tool:'inspect_3d_point',args:{view:'front',point:[.5,.5]}})).tool,'inspect_3d_point');
 assert.throws(()=>parseRuaToolCall(body({thought:'bad',tool:'unknown_tool',args:{}})));

 const traceDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'rua-test-'));
 const gateway=new RuaAgentGateway({
  config:{baseUrl:'https://example.com/v1',model:'test',timeoutMs:1000,maxCallsPerServerSession:10},
  apiKey:'fixture',traceDirectory,
  fetchImpl:async(_,request)=>{
   const parsed=JSON.parse(request.body);
   assert.equal(parsed.messages.length,4); // system + prev assistant + prev user feedback + current user
   assert.equal(parsed.messages[3].content.filter(c=>c.type==='image_url').length,3);
   return new Response(JSON.stringify(body(call)));
  },
 });
 const packets=[
  {sensorId:'fixed-rgb',tick:120,image:'data:image/jpeg;base64,YQ=='},
  {sensorId:'quad-views',tick:120,image:'data:image/jpeg;base64,YQ=='},
  {sensorId:'online-map',tick:120,image:'data:image/jpeg;base64,YQ=='},
 ];
 try{
  const res=await gateway.decide({
   episodeId:'rua-1',packets,
   turns:[{assistant:'{"thought":"前视受阻","tool":"turn_in_place","args":{"yawDeltaDeg":-90}}',feedback:'已转向'}],
   state:{simTime:8.5,step:1,fireMapped:false,workPoseReady:false,survivorCount:0},
  });
  assert.equal(res.ok,true);assert.deepEqual(res.action,call);
 }finally{fs.rmSync(traceDirectory,{recursive:true,force:true});}
});

test('RUA state allowlist carries pose, clearance and revisit receipt into request text',()=>{
 const gateway=new RuaAgentGateway({config:{baseUrl:'https://example.com/v1',model:'test',temperature:0}});
 const raw={simTime:9,step:2,fireMapped:false,workPoseReady:false,survivorCount:0,
  pose:[1.2,-3.4],headingDeg:270,revisitWarning:'visited-position',
  viewClearance:{front:{openDepthM:3.2,bestNewFloor:[.62,.8],leadsToVisited:false,leadsToFrontier:true,hiddenTruth:'fire'},
   right:{openDepthM:20,bestNewFloor:[4,2],leadsToVisited:'yes',leadsToFrontier:false,extra:'secret'},
   back:{openDepthM:1.5,bestNewFloor:null,leadsToVisited:true,leadsToFrontier:false,private:'x'}},
  fields:{abnormal:true},outcome:'controlled',extra:'must be dropped'};
 const clean=gateway.cleanInput({packets:[{sensorId:'fixed-rgb',tick:1,image:'data:image/jpeg;base64,YQ=='},{sensorId:'quad-views',tick:1,image:'data:image/jpeg;base64,YQ=='}],state:raw});
 assert.deepEqual(clean.state.viewClearance,{front:{openDepthM:3.2,bestNewFloor:[.62,.8],leadsToVisited:false,leadsToFrontier:true},back:{openDepthM:1.5,bestNewFloor:null,leadsToVisited:true,leadsToFrontier:false}});
 assert.deepEqual(clean.state.pose,[1.2,-3.4]);assert.equal(clean.state.revisitWarning,'visited-position');
 const request=gateway.buildRequest(clean),summary=request.messages.at(-1).content[0].text;
 assert.match(summary,/viewClearance/);assert.match(summary,/revisitWarning/);assert.match(summary,/1.2/);
 assert.doesNotMatch(summary,/hiddenTruth|abnormal|outcome|private|extra/);
});

test('view clearance ranks reachable floor frontiers and identifies a visited corridor',()=>{
 const nav=new OnlineDepthMapper({size:140});
 nav.grid.fill(0);nav.data.blocked.fill(0);nav.rebuild();nav.trail=[[0,0]];
 const views=new Map();
 for(const view of ['front','right','back','left']){
  const pose=viewPose([0,0],0,view),scan=simulateDepthScan({pose,width:80,height:45,depthGeometry:{raycast(o,d){
   if(d[1]>=-.05)return null;const t=-o[1]/d[1];return t<4.5?{distance:t}:null;
  }}});
  views.set(view,{scan});
 }
 // Mark sampled points in front as an old corridor; side views remain unexplored.
 const frontScan=views.get('front').scan;
 for(let y=20;y<=36;y+=2)for(let x=9;x<=70;x+=3){
  const hit=scanHit(frontScan,[(x+.5)/80,(y+.5)/45]);
  if(hit.hit&&Math.abs(hit.position[1])<.08)nav.trail.push([hit.position[0],hit.position[2]]);
 }
 nav.facesFrontier=(from,to)=>Math.abs(to[0])<.3;
 const summary=summarizeViewClearance(views,nav);
 assert.equal(summary.right.leadsToFrontier,true);
 assert.equal(summary.front.leadsToVisited,true);
 assert.ok(summary.right.bestNewFloor||summary.left.bestNewFloor);
 assert.ok(Object.values(summary).every(v=>Number.isFinite(v.openDepthM)&&typeof v.leadsToVisited==='boolean'));
 assert.ok(Object.values(summary).some(v=>v.leadsToVisited)&&Object.values(summary).some(v=>!v.leadsToVisited&&v.bestNewFloor));
});

test('repeated inspect pixel returns explicit feedback and stops repeated no-progress calls',async()=>{
 const mapper=new OnlineDepthMapper({size:40});
 mapper.reachableFloor=()=>new Uint8Array(mapper.data.blocked.length).fill(1);
 mapper.facesFrontier=()=>true;mapper.trail=[];
 const pose={position:[0,.5,0],target:[0,0,1]},scan={pose,fov:65,width:8,height:8,maxRange:4.5,depth:new Float32Array(64).fill(2)};
 let n=0,lastFeedback='';
 const result=await runRuaAgentLoop({episode:{id:'repeat',robot:[0,0],tick:120,time:6,done:false,nav:mapper,integrate(){},proprioception(){return{robot:this.robot};}},
  alarm:{tick:120,image:'data:image/jpeg;base64,YQ=='},acquire:async()=>({rgb:new Uint8Array(256),thermal:new Uint8Array(256),scan,width:8,height:8}),
  packPackets:async()=>[{sensorId:'fixed-rgb',tick:120,image:'data:image/jpeg;base64,YQ=='}],
  decide:async input=>{n++;if(n>1)lastFeedback=input.turns.at(-1).feedback;return {ok:true,action:{thought:'测量',tool:'inspect_3d_point',args:{view:'front',point:[.5,.5]}}};},
  act:async()=>({reason:'unused'}),notify(){},drawMap(){},stopped:()=>false});
 assert.equal(result.reason,'repeated-tool-without-progress');assert.equal(result.calls.length,3);
 assert.equal(result.calls[0].receipt,'inspected');assert.equal(result.calls[1].receipt,'repeat-inspect');
 assert.match(lastFeedback,/已经测量|已测量/);assert.match(lastFeedback,/leadsToVisited=false/);
});

test('NAV02 repeated not-floor bans the view and raises request temperature for just one recovery turn',async()=>{
 const mapper=new OnlineDepthMapper({size:40});
 const pose={position:[0,.5,0],target:[0,.5,1]};
 const scan={pose,fov:65,width:12,height:8,maxRange:4.5,depth:new Float32Array(96).fill(.15)};
 const packets=['fixed-rgb','quad-views'].map(sensorId=>({sensorId,tick:1,image:'data:image/jpeg;base64,YQ=='}));
 const gateway=new RuaAgentGateway({allowRecovery:true,config:{baseUrl:'https://example.com/v1',model:'test',temperature:0}});
 const episode={id:'floor',robot:[0,0],heading:0,time:1,tick:20,nav:mapper,integrate(){}};
 const temps=[],feedback=[];
 const result=await runRuaAgentLoop({recoverFloorFailures:true,episode,alarm:{},stopped:()=>false,notify(){},drawMap(){},
  acquire:async()=>({scan,rgb:new Uint8Array(384),thermal:new Uint8Array(384),width:12,height:8}),
  packPackets:async()=>packets,decide:async input=>{
   temps.push(gateway.buildRequest(gateway.cleanInput(input)).temperature);feedback.push(input.turns.at(-1)?.feedback);
   const n=temps.length;
   if(n===6)return {ok:true,action:{tool:'turn_in_place',args:{yawDeltaDeg:90}}};
   if(n===7)return {ok:true,action:{tool:'finish_mission',args:{conclusion:'unresolved'}}};
   return {ok:true,action:{tool:'navigate_to_pixel',args:{view:'front',point:[.5,.5]}}};
  },act:async action=>{assert.equal(action.type,'nav-turn');return {reason:'turned'};}});
 assert.deepEqual(temps,[0,0,0,0,0,.3,0]);
 assert.match(feedback[2],/禁用视图 front/);assert.match(feedback[2],/原地转向/);
 assert.deepEqual(result.calls.slice(0,5).map(c=>c.receipt),['not-floor','not-floor',...Array(3).fill('banned-floor-view')]);
});

test('runRuaAgentLoop supports multi-turn inspect, mark_survivor, navigate, and local handoff recovery',async()=>{
 const mapper=new OnlineDepthMapper({size:120});
 let step=0,workReady=false;
 const episode={
  id:'rua-loop',robot:[0,0],tick:120,time:6.0,done:false,nav:mapper,
  integrate(){},proprioception(){return {robot:this.robot};},
  mapTarget(anchor){this.registered=anchor;},
 };
 const pose={position:[0,.5,0],target:[0,0,1]};
 const scan={pose,fov:65,width:3,height:3,depth:new Float32Array(9).fill(Math.hypot(.5,1)),maxRange:4.5};
 const decisions=[
  {thought:'先测距确认人员',tool:'inspect_3d_point',args:{view:'front',point:[.5,.5]}},
  {thought:'标记被困人员禁喷',tool:'mark_survivor',args:{view:'front',point:[.5,.5],note:'被困人员'}},
  {thought:'走向火源方向',tool:'navigate_to_pixel',args:{view:'front',point:[.5,.5]}},
 ];
 const result=await runRuaAgentLoop({
  episode,alarm:{tick:120,image:'data:image/jpeg;base64,YQ=='},
  stopped:()=>false,drawMap(){},notify(){},
  packPackets:async()=>[{sensorId:'fixed-rgb',tick:120,image:'data:image/jpeg;base64,YQ=='}],
  canHandoff:()=>workReady,
  acquire:async()=>({rgb:new Uint8Array(64),thermal:new Uint8Array(64),scan,width:4,height:4}),
  decide:async input=>{
   const action=decisions[step++];
   if(step===2)assert.ok(input.turns.at(-1).feedback.includes('3D 测量结果'));
   return {ok:true,action};
  },
  act:async()=>{
   episode.robot=[0,1];
   mapper.fireAnchor=[0,.6,2];
   episode.nav.detectAndMapFire=()=>({found:true,anchor:[0,.6,2],hotPixels:40,uv:[.5,.5]});
   workReady=true;
   return {reason:'arrived'};
  },
  engageLocalSuppression:async()=>({done:true}),
 });
 assert.equal(mapper.survivors.length,1);
 assert.equal(result.completed,true);
 assert.equal(result.calls.length,3);
});
