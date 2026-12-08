import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Navigation} from './episode-v2.mjs';
import {VisualGeometry,cameraRay,groundPixel,groundVisualDirective,resolveVisualMove} from './visual-geometry.mjs';
import {VisualEpisode,replayVisual} from './visual-episode.mjs';
import {visualInput,validateVisualAction} from './visual-protocol.mjs';
import {VisualGateway} from './visual-gateway.mjs';
const read=p=>JSON.parse(fs.readFileSync(new URL(p,import.meta.url)));
const nav=new Navigation(read('../../outputs/fire_episode_v1/navigation.json')),geometry=read('../../outputs/fire_app_demo/candidate-geometry.json');
const bytes=fs.readFileSync(new URL('../../outputs/fire_app_demo/visual-geometry.bin',import.meta.url));
const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),read('../../outputs/fire_app_demo/visual-geometry.json'));
const make=(config={})=>new VisualEpisode(nav,geometry,depth,config,17,'visual-test');
function packets(e){return ['fixed-rgb','robot-rgb','robot-thermal'].map(sensorId=>({episodeId:e.id,tick:e.tick,simTime:e.time,sensorId,valid:true,width:960,height:540,
 pose:sensorId==='fixed-rgb'?{position:[6.65,2.25,-3.3],target:[4.6,.95,-3.9]}:{position:[e.robot[0],.5,e.robot[1]],target:e.lookAt},fov:65,near:.025,far:25,projectionMatrix:Array(16).fill(0),viewMatrix:Array(16).fill(0),image:null,cues:{}}));}
function observe(e){const p=packets(e);e.recordObservation(p);return p;}
const move=e=>({type:'visualMove',observationId:e.visualObservation.id,sensorId:'robot-rgb',point:[.5,.8],suspectedFire:null});
function act(e,a){const result=e.command(a);while(e.pending&&!e.done)e.step();return result;}

test('a changed RGB plume can ground on its foreground support, but a static warm patch cannot redirect depth',()=>{
 const packet={valid:true,width:120,height:100},point=[.5,.43],pixels=new Uint8Array(120*100*4);
 for(let y=40;y<=48;y++)for(let x=54;x<=66;x++)pixels.set([230,130,20,255],(y*120+x)*4);
 const geometry={depth:(_,uv)=>{const distance=uv[1]<.5?4:1;return {distance,position:[0,0,distance],surface:'static-mesh'};}};
 const locate=reference=>groundVisualDirective(packet,point,geometry,false,{pixels,reference});
 assert.deepEqual(locate(new Uint8Array(pixels.length)).anchor,[0,0,1]);
 assert.deepEqual(locate(pixels).anchor,[0,0,4]);
});

test('camera pixel convention: center forward, image right and top have correct signs',()=>{
 const p={width:960,height:540,fov:65,pose:{position:[0,0,0],target:[0,0,-1]}};
 assert.deepEqual(cameraRay(p,[.5,.5]).direction,[0,0,-1]);assert.ok(cameraRay(p,[.8,.2]).direction[0]>0);assert.ok(cameraRay(p,[.8,.2]).direction[1]>0);
});
test('optional demo click tolerance stays local and requires changed RGB plus foreground support',()=>{
 const packet={valid:true,width:600,height:400},point=[.45,.4],pixels=new Uint8Array(600*400*4);
 for(let y=140;y<=160;y++)for(let x=276;x<=300;x++)pixels.set([230,130,20,255],(y*600+x)*4);
 const geometry={depth:(_,uv)=>{const distance=uv[1]<.41?4:1;return {distance,position:[0,0,distance],surface:'static-mesh'};}};
 const locate=(seedRadiusPixels,reference=new Uint8Array(pixels.length),p=point)=>groundVisualDirective(packet,p,geometry,false,{pixels,reference,seedRadiusPixels});
 assert.deepEqual(locate(4).anchor,[0,0,4]);
 assert.deepEqual(locate(8).anchor,[0,0,1]);
 assert.deepEqual(locate(8,pixels).anchor,[0,0,4]);
 assert.deepEqual(locate(999,undefined,[.2,.4]).anchor,[0,0,4]);
});
test('real room depth grounds a visible floor pixel and produces a collision-free local stop',()=>{
 const e=make(),p=observe(e),r=resolveVisualMove({action:move(e),packets:p,robot:e.robot,nav,geometry:depth,screenPresent:false});
 assert.equal(r.ok,true);assert.ok(Math.abs(r.anchor[1]-.026)<1e-5);assert.ok(r.snap<=.45);assert.ok(r.pathLength<=6);
 assert.ok(r.path.slice(1).every((v,i)=>nav.segment(r.path[i],v)));assert.ok(!geometry.cells.some(c=>JSON.stringify(c.position)===JSON.stringify(r.position)),'not constrained to previous candidate samples');
 assert.equal(groundPixel(p[1],[.5,.65],depth,false,{floor:true}).reason,'destination-not-floor');
});
test('executor has no semantic target input and is insensitive to fire truth and candidate samples',()=>{
 const a=make(),b=make({scenario:'tv-benign',effectiveness:0,reignite:true});observe(a);observe(b);
 b.geometry={targets:{},cells:[]};assert.equal(a.command(move(a)).ok,true);assert.equal(b.command(move(b)).ok,true);assert.deepEqual(a.lastGrounding,b.lastGrounding);
});
test('out-of-range, thermal destination and old waypoint actions reject',()=>{
 const e=make();observe(e);const a=move(e);
 for(const bad of [{...a,point:[-.1,.5]},{...a,point:[.5,NaN]},{...a,sensorId:'robot-thermal'},{...a,position:[0,0]},{type:'moveTo',viewpoint:'operate'}])assert.ok(validateVisualAction(bad));
 assert.equal(validateVisualAction({...a,suspectedFire:{sensorId:'robot-thermal',point:[.5,.5]}}),null);
});
test('visual goals stay tied to their source frame and are re-grounded only within the bounded age window',()=>{
 const e=make();observe(e);const old=move(e);observe(e);assert.equal(e.command(old).reason,'stale-visual-frame');
 const fresh=move(e);act(e,{type:'wait',duration:1});const withinWindow=e.command(fresh);assert.equal(withinWindow.ok,true);assert.equal(e.lastGrounding.sourceAgeSeconds,1);assert.ok(e.pending);
 const expired=make();observe(expired);const late=move(expired);act(expired,{type:'wait',duration:21});const before=[...expired.robot];assert.equal(expired.command(late).reason,'stale-visual-frame');assert.deepEqual(expired.robot,before);assert.equal(expired.pending,null);
});
test('unavailable RGB, no depth and depth edges fail explicitly',()=>{
 const e=make(),p=packets(e);p[1].valid=false;e.recordObservation(p);assert.equal(e.command(move(e)).reason,'sensor-unavailable');
 assert.equal(groundPixel({...p[1],valid:true},[.5,.5],{depth:()=>null},false).reason,'no-surface-depth');
 let count=0;const unstable={depth:()=>++count===1?{position:[0,0,0],normal:[0,1,0],distance:1}:null};
 assert.equal(groundPixel({...p[1],valid:true},[.5,.5],unstable,false).reason,'unstable-depth-edge');
});
test('unreachable point rejects rather than substituting semantic or distant waypoint',()=>{
 const e=make(),p=observe(e),result=resolveVisualMove({action:{...move(e),point:[.2,.65]},packets:p,robot:e.robot,nav,geometry:depth,screenPresent:false});
 assert.equal(result.ok,false);assert.equal(result.reason,'no-reachable-local-stop');
});
test('movement, camera orientation, suppression at unsampled position and replay are deterministic',()=>{
 const e=make();observe(e);assert.equal(act(e,move(e)).ok,true);assert.equal(e.lastResult.action,'visualMove');assert.deepEqual(e.lookAt,e.lastGrounding.lookAt);
 act(e,{type:'wait',duration:6});assert.equal(act(e,{type:'suppress',target:'tv',duration:5}).ok,true);assert.notEqual(e.extinguishedAt,null);
 observe(e);const log=e.export(),restored=replayVisual(log,nav,geometry,depth);assert.deepEqual(restored.state(),e.state());assert.deepEqual(restored.events,e.events);
 const altered=structuredClone(log);altered.events.find(v=>v.type==='visual-grounding').grounding.position[0]+=.1;assert.throws(()=>replayVisual(altered,nav,geometry,depth),/grounding replay mismatch/);
});
test('fire hypothesis is independent from the floor destination and never changes path selection',()=>{
 const e=make(),p=observe(e),a=move(e),args={packets:p,robot:e.robot,nav,geometry:depth,screenPresent:false};
 const plain=resolveVisualMove({...args,action:a}),marked=resolveVisualMove({...args,action:{...a,suspectedFire:{sensorId:'robot-rgb',point:[.5,.45]}}});
 assert.deepEqual(plain.path,marked.path);assert.notEqual(marked.suspectedFire,null);assert.equal(marked.dependencies.fireHypothesis,'unverified');
});
test('runtime occluder participates in depth independently of fire state',()=>{
 const origin=[6,1.5,-4],direction=[-1,0,0],closed=depth.raycast(origin,direction,{screenPresent:true}),open=depth.raycast(origin,direction,{screenPresent:false});
 assert.equal(closed.surface,'runtime-occluder');assert.ok(closed.distance<(open?.distance??Infinity));
});
test('two different camera pixels snapping to the same stop report reorientation, and receipt tampering fails replay',()=>{
 const e=make();observe(e);act(e,{...move(e),point:[.53,.78],suspectedFire:{sensorId:'robot-rgb',point:[.52,.32]}});const position=[...e.robot];
 observe(e);act(e,{...move(e),sensorId:'fixed-rgb',point:[.56,.78]});assert.deepEqual(e.robot,position);assert.equal(e.lastResult.reason,'reoriented-at-current-stop');
 const log=e.export();assert.deepEqual(replayVisual(log,nav,geometry,depth).events,e.events);
 log.events.find(v=>v.type==='action-result').reason='fabricated';assert.throws(()=>replayVisual(log,nav,geometry,depth),/execution event replay/);
});
test('visual gateway strips injected map/cues, sends exactly three images and preserves pixel history',async()=>{
 const e=make(),p=observe(e),base=new URL('../../outputs/fire_episode_v2/',import.meta.url),row=JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').split('\n')[0]),assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
 for(let i=0;i<3;i++)p[i].image='data:image/png;base64,'+fs.readFileSync(new URL(assets[row.input.packets[i].image.sha256].path,base)).toString('base64');
 const input=visualInput(e.proprioception(),p,[{tick:0,action:move(e),result:{ok:false,reason:'no-surface-depth',action:'visualMove'}}],e.visualObservation.id);
 input.proprioception.busy=true;input.proprioception.activeTask={type:'wait',remainingTicks:40,taskId:'visual-run/task-2',elapsedTicks:20,maxDurationTicks:60};
 input.map.secretCoordinates=[4.25,1,-4.43];input.packets[0].cues={secret:'hidden'};let sent;
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'visual-gateway-'));
 const gateway=new VisualGateway({apiKey:'test',traceDirectory:temp,fetchImpl:async(_url,request)=>{sent=JSON.parse(request.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(move(e))}}]}));}});
 const inspection=gateway.inspect(input);assert.equal(gateway.calls,0);assert.equal(inspection.attachments.length,3);assert.ok(!inspection.metadataText.includes('secretCoordinates'));assert.ok(!inspection.metadataText.includes('hidden'));assert.ok(!inspection.metadataText.includes('candidates'));assert.ok(inspection.metadataText.includes('visual-run/task-2'));
 const result=await gateway.decide(input);assert.equal(result.ok,true);assert.equal(result.inspection.requestSha256,inspection.requestSha256);assert.equal(sent.messages[1].content.filter(v=>v.type==='image_url').length,3);
 assert.deepEqual(gateway.cleanInput(input).history[0].action,move(e));
 const stale=structuredClone(input);stale.proprioception.tick++;stale.proprioception.simTime=stale.proprioception.tick*.05;assert.throws(()=>gateway.inspect(stale),/fresh visual/);
 const extra=structuredClone(input);extra.packets.push({...p[0],sensorId:'spectator'});assert.throws(()=>gateway.inspect(extra),/three sensor/);
 const response=a=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(a)}}]});
 assert.throws(()=>gateway.parseAction(response({...move(e),observationId:'old'}),input),/stale/);
});
