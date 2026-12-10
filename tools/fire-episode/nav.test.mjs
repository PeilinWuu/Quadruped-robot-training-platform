import test from 'node:test';
import assert from 'node:assert/strict';
import {OnlineDepthMapper,simulateDepthScan,detectAndMapFire,FREE,UNKNOWN} from './online-mapper.mjs';
import {NavCommanderGateway,parseNavigation} from './nav-commander-gateway.mjs';
import {createNavEpisode,replayNav} from './nav-episode.mjs';
import {exploreFromAlarm} from './nav-explorer.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {floorHit,snapFloorPixel,viewPose} from './online-mapper.mjs';
import {groundHeight,apartmentPass,surfacePlayback} from './nav02-state.mjs';

test('NAV02 accepts the bedroom floor and starts with only a footprint on its online map',()=>{
 const e=createNavEpisode('modern-floor','NAV02'),range=e.nav.floorRange;
 assert.equal(e.config.duration,180);
 assert.equal(e.config.speed,.65);
 assert.ok(e.nav.grid.filter(v=>v===UNKNOWN).length>e.nav.grid.length*.99);
 assert.ok(floorHit(-.083,range)&&floorHit(0,range));
 assert.ok(!floorHit(-.15,range)&&!floorHit(.09,range));
 const sensor={raycast:()=>({distance:.203})},y=groundHeight(sensor,e.robot);
 const pose=viewPose(e.robot,0,'front',y);
 assert.ok(Math.abs(pose.position[1]-.417)<1e-8);
 const floor={raycast:(o,d)=>d[1]<0?{distance:Math.min(4.5,(-.083-o[1])/d[1])}:null};
 const scan=simulateDepthScan({pose,width:8,height:5,depthGeometry:floor});
 scan.floorRange=range;
 assert.ok(Math.abs(snapFloorPixel(scan,[.5,.9]).position[1]+.083)<1e-6);
 e.integrate(scan);e.command({type:'nav-turn',degrees:90});e.command({type:'report',conclusion:'unresolved'});
 assert.deepEqual(replayNav(e.export()).state(),e.state());
});

test('NAV02 char frame persists after extinguishment while embers cool, isolated to spectator RGB',()=>{
 const e=createNavEpisode('modern-cooling','NAV02'),meta={frames:180,fps:12};
 e.tick=200;e.extinguishedAt=e.time;
 const first=surfacePlayback(e.sourceFields(),meta);
 e.tick+=120;
 const cooled=surfacePlayback(e.sourceFields(),meta);
 assert.ok(first.frame>0&&first.frame===cooled.frame&&first.glow>cooled.glow);
 assert.equal(apartmentPass('spectator','rgb'),true);
 for(const kind of ['fixed','robot','spectator'])for(const pass of ['thermal','mask'])assert.equal(apartmentPass(kind,pass),false);
 for(const kind of ['fixed','robot'])assert.equal(apartmentPass(kind,'rgb'),false);
});

test('empty map blocks unknown cells; onboard ranges open a doorway and inflate its jambs',()=>{
 const mapper=new OnlineDepthMapper({size:240});
 assert.ok(mapper.grid.every(v=>v===UNKNOWN));
 const pose={position:[0,.5,0],target:[0,.4,1]};
 // Synthetic kitchen wall at z=1, with a 1.1 m clear opening. The mapper only sees range pixels.
 const depthGeometry={raycast(o,d){
  const wall=(1-o[2])/d[2],floor=-o[1]/d[1];
  const t=Math.min(d[1]<0?floor:Infinity,Math.abs(o[0]+wall*d[0])>.55?wall:Infinity);
  return t<4.5?{distance:t}:null;
 }};
 const scan=simulateDepthScan({pose,depthGeometry});
 mapper.integrateDepthScan(scan);
 assert.ok(mapper.planExploredPath([0,0],[0,1.65]));
 assert.equal(mapper.free([.64,1]),false);assert.equal(mapper.planExploredPath([0,0],[0,-2]),null);
 assert.deepEqual(scan.depth,simulateDepthScan({pose,depthGeometry}).depth);
});

test('an invalid point consumes one call, a corrected point moves, and a fused detection ends cloud navigation',async()=>{
 const calls=[],actions=[];
 const episode={id:'test',robot:[0,0],tick:120,integrate(){},proprioception(){return {robot:this.robot};},
  nav:{detectAndMapFire:()=>actions.length?{found:true,anchor:[0,.3,2],hotPixels:30,uv:[.5,.5]}:{found:false}},
  mapTarget(anchor){this.registered=anchor;}};
 const pose={position:[0,.5,0],target:[0,-.5,2]};
 const result=await exploreFromAlarm({episode,alarm:{tick:120},stopped:()=>false,drawMap(){},notify(){},
  acquire:async()=>({scan:{pose,fov:65,width:1,height:1,depth:[Math.hypot(.5,1)],maxRange:4.5}}),
  decide:async input=>{
   calls.push(structuredClone(input.history));
   return calls.length===1?{ok:false,error:'invalid navigation directive'}:
    {ok:true,action:{directive:'point_navigate',view:'front',point:[.5,.5],thought:'可见地板'}};
  },act:async action=>{actions.push(action);return {reason:'arrived'};}});
 assert.deepEqual(calls,[[],[{receipt:'invalid-point-format'}]]);
 assert.equal(actions.length,1);assert.equal(actions[0].type,'nav-checkpoint');
 assert.equal(result.calls.length,2);assert.deepEqual(episode.registered,result.handoff.anchor);
});
test('paths through explored cells stop at 2.5 m and never cross an unknown barrier',()=>{
 const m=new OnlineDepthMapper({size:220});
 m.grid.fill(FREE);m.rebuild();
 const path=m.planExploredPath([-2,0],[2,0]);
 assert.deepEqual(path.at(-1),[.5,0]);
 for(let i=0;i<m.grid.length;i++)if(Math.abs(m.point(i)[0])<.2)m.grid[i]=UNKNOWN;
 m.rebuild();assert.equal(m.planExploredPath([-2,0],[2,0]),null);
});
test('fire mapping requires a connected thermal cluster, nearby warm RGB and a valid range',()=>{
 const width=20,height=20,rgbPixels=new Uint8Array(1600),thermalPixels=new Uint8Array(1600);
 const depthScan={width,height,pose:{position:[0,.5,0],target:[0,.5,1]},fov:65,maxRange:4.5,depth:new Float32Array(400).fill(2)};
 const data={width,height,rgbPixels,thermalPixels,depthScan},m=new OnlineDepthMapper();
 for(let y=7;y<12;y++)for(let x=8;x<13;x++)thermalPixels[4*(y*width+x)]=200;
 assert.equal(m.detectAndMapFire(data).found,false);
 for(let i=0;i<400;i++)rgbPixels.set([245,124,30,255],i*4);
 const found=m.detectAndMapFire(data);assert.deepEqual(m.fireAnchor,found.anchor);
 assert.equal(found.hotPixels,25);assert.ok(Math.abs(found.anchor[2]-2)<.03);
 depthScan.depth.fill(4.5);assert.equal(detectAndMapFire(data).found,false);
});
test('online path events replay without either frozen map file',()=>{
 const e=createNavEpisode('nav-test');e.command({type:'nav-turn',degrees:-90});e.command({type:'report',conclusion:'unresolved'});
 assert.deepEqual(replayNav(e.export()).state(),e.state());
});
test('navigation schema and eight-call budget apply to the actual five-image request',async()=>{
 const directive={thought:'前方可见地面',directive:'point_navigate',view:'front',point:[.5,.8]};
 const body=a=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(a)}}]});
 assert.deepEqual(parseNavigation(body(directive)),directive);assert.throws(()=>parseNavigation(body({...directive,point:[2,0]})));
 const traceDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'nav-test-'));let calls=0;
 const gateway=new NavCommanderGateway({config:{baseUrl:'https://example.com/v1',model:'test',timeoutMs:1000,maxCallsPerServerSession:9},apiKey:'fixture',traceDirectory,
  fetchImpl:async(_,request)=>{calls++;const s=JSON.parse(request.body).messages[1].content;assert.equal(s.filter(x=>x.type==='image_url').length,5);
   assert.ok(!s[0].text.includes('hidden'));return new Response(JSON.stringify(body(directive)));}});
 const packets=['fixed-rgb','front','right','back','left'].map(sensorId=>({sensorId,tick:120,image:'data:image/png;base64,YQ==',hidden:true}));
 try{for(let i=0;i<8;i++)assert.equal((await gateway.decide({episodeId:'budget',packets,history:[]})).ok,true);
 assert.throws(()=>gateway.decide({episodeId:'budget',packets,history:[]}),/budget/);assert.equal(calls,8);}
 finally{fs.rmSync(traceDirectory,{recursive:true,force:true});}
});
test('compact two-JPEG quad montage protocol sends two images and concise prompt',async()=>{
 const directive={thought:'右门可行',directive:'point_navigate',view:'right',point:[.65,.75]};
 const body={choices:[{finish_reason:'stop',message:{content:JSON.stringify(directive)}}]};
 const traceDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'nav-compact-'));
 const gateway=new NavCommanderGateway({config:{baseUrl:'https://example.com/v1',model:'test',timeoutMs:1000,maxCallsPerServerSession:4},apiKey:'fixture',traceDirectory,
  fetchImpl:async(_,request)=>{
   const parsed=JSON.parse(request.body);
   assert.equal(parsed.messages[1].content.filter(x=>x.type==='image_url').length,2);
   assert.ok(parsed.messages[0].content.includes('2×2拼图'));
   assert.ok((parsed.max_tokens??999)<=120);
   return new Response(JSON.stringify(body));
  }});
 const packets=[{sensorId:'fixed-rgb',tick:120,image:'data:image/jpeg;base64,YQ=='},{sensorId:'quad-views',tick:120,image:'data:image/jpeg;base64,YQ=='}];
 try{const res=await gateway.decide({episodeId:'compact-1',packets,history:[]});assert.equal(res.ok,true);assert.deepEqual(res.action,directive);}
 finally{fs.rmSync(traceDirectory,{recursive:true,force:true});}
});
test('mapped fire without reachable work pose retains MLLM guidance until work pose appears',async()=>{
 const calls=[],actions=[];let workReady=false;
 const episode={id:'recover',robot:[0,0],tick:120,integrate(){},proprioception(){return {robot:this.robot};},
  nav:{detectAndMapFire:()=>({found:true,anchor:[0,.3,3.5],hotPixels:120,uv:[.5,.4]})},
  mapTarget(anchor){this.registered=anchor;}};
 const pose={position:[0,.5,0],target:[0,-.5,2]};
 const result=await exploreFromAlarm({episode,alarm:{tick:120},stopped:()=>false,drawMap(){},notify(){},
  canHandoff:()=>workReady,
  acquire:async()=>({scan:{pose,fov:65,width:1,height:1,depth:[Math.hypot(.5,1)],maxRange:4.5}}),
  decide:async input=>{
   calls.push(structuredClone(input.history));
   return {ok:true,action:{directive:'point_navigate',view:'front',point:[.5,.5],thought:'绕障靠近火源'}};
  },act:async action=>{actions.push(action);workReady=true;return {reason:'arrived'};}});
 assert.equal(calls.length,1);
 assert.equal(calls[0].at(-1)?.receipt,'fire-mapped-need-closer-approach');
 assert.equal(actions.length,1);
 assert.ok(result.handoff);
});

