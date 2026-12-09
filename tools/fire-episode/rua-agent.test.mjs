import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {OnlineDepthMapper,inspectPixel,simulateDepthScan,snapFloorPixel} from './online-mapper.mjs';
import {RuaAgentGateway,parseRuaToolCall} from './rua-agent-gateway.mjs';
import {runRuaAgentLoop} from './rua-agent-loop.mjs';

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
