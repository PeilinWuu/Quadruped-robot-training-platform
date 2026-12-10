import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Navigation,WAYPOINTS} from './episode-v2.mjs';
import {generateCandidates,workEligibility,segmentBox,SCREEN} from './candidate-planner.mjs';
import {CandidateEpisode,replayCandidates} from './candidate-episode.mjs';
import {candidateInput,validateAction,rebindCandidateAction} from './candidate-protocol.mjs';
import {CandidateGateway,parseCandidateAction} from './candidate-gateway.mjs';
import {executeSurvey} from './survey-executor.mjs';
import {executeCandidatePlan,delegateHandoffAction,publicThermalNeedsRepeat,reviewCandidateReport,confirmCandidateReport,canPrefetchCandidate,legacyProposalExpired,candidateVerificationStatus} from './candidate-executor.mjs';
import {DEVELOPMENT} from './suite.mjs';
import {CommanderGateway,parseDirective} from './commander-gateway.mjs';
import {extendOodGeometry,getOodCase,OodEpisode} from './ood-suite.mjs';
import {VisualGeometry,groundPixel,visualTargetRegistration} from './visual-geometry.mjs';
import {validateSprayMetadata,sprayEnvelope} from './showcase-volume-contract.mjs';
import {loadDisplayPayload,validatePayloadMetadata} from './extinguisher-rig.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
const geometry=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_app_demo/candidate-geometry.json',import.meta.url)));
const make=(config={})=>new CandidateEpisode(nav,geometry,config,17,'test');
test('a depth hit on a low sofa seat yields reachable observation and eligible work poses',()=>{
 const e=make(),anchor=[5.400502,.547317,-2.144016];
 const bytes=fs.readFileSync(new URL('../../outputs/fire_app_demo/visual-geometry.bin',import.meta.url));
 const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),{});
 const registration=visualTargetRegistration({anchor,geometry,depthGeometry:depth});
 e.registerVisualTarget(registration);
 const poses=e.candidates().candidates.filter(p=>p.target===registration.id);
 for(const role of ['observe','work']){
  const pose=poses.find(p=>p.role===role);
  assert.ok(pose,role);
  assert.ok(nav.path(e.robot,pose.position));
  assert.deepEqual(pose.lookAt,anchor);
  if(role==='work')assert.ok(workEligibility(nav,e.geometry,pose.position,registration.id,false).ok);
 }
});
test('DEMO01 is unregistered at start, shares the bake anchor and replays dose-dependent visuals exactly',()=>{
 const {config,seed}=getOodCase('DEMO01'),layout=JSON.parse(fs.readFileSync(new URL('showcase/demo-layout.json',import.meta.url)));
 assert.deepEqual(config.ood.sourcePosition,layout.sourcePosition);
 assert.equal(layout.fire.cellSize,.025);
 const grid=layout.fire.upper.map((v,i)=>Math.ceil((v-layout.fire.lower[i])/layout.fire.cellSize));
 assert.ok(grid[1]*grid[2]<=8192,'fixed-grid volume atlas fits conservative WebGL texture size');
 const viewer=fs.readFileSync(new URL('demo-viewer.mjs',import.meta.url),'utf8');
 assert.ok(!viewer.includes("surfaceProp('Showcase fabric patch'"),'no opaque proxy on rug');
 assert.ok(viewer.includes("row.sofa&&episode.ood?.scene==='living-room-showcase'"),'sofa thermal material is showcase only');
 const e=new OodEpisode(nav,structuredClone(geometry),config,seed,'showcase-replay');
 assert.deepEqual(Object.keys(e.geometry.targets).sort(),['stove','tv']);
 const bytes=fs.readFileSync(new URL('../../outputs/fire_app_demo/visual-geometry.bin',import.meta.url));
 const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),{});
 e.registerVisualTarget(visualTargetRegistration({anchor:layout.sourcePosition,geometry,depthGeometry:depth}));
 const work=e.candidates().candidates.filter(c=>c.target==='visual_target_1'&&c.role==='work');
 assert.ok(work.length>=2);assert.ok(work.every(c=>nav.free(c.position)&&c.distanceToTarget>=.8&&c.distanceToTarget<=1.6));
 act(e,{type:'moveTo',viewpoint:work[0].id});act(e,{type:'wait',duration:6});
 const before=e.sourceFields().flame;act(e,{type:'suppress',target:'visual_target_1',duration:2});
 assert.ok(e.sourceFields().flame>0&&e.sourceFields().flame<before);
 act(e,{type:'suppress',target:'visual_target_1',duration:5});
 assert.equal(e.sourceFields().flame,0);assert.ok(e.sourceFields().smoke>0);assert.equal(e.misappliedResource,0);
 act(e,{type:'report',conclusion:'unresolved'});
 const restored=replayCandidates(e.export(),nav,geometry,OodEpisode);
 assert.deepEqual(restored.state(),e.state());assert.deepEqual(restored.events,e.events);
});
test('spray metadata validates grid, non-emission, filenames and hashes; fade is bounded',()=>{
 const meta={schema:'houdini-pyro-browser-v1',renderProfile:'showcase-spray-v1',coordinateSpace:'nozzle-local-positive-z',
  emission:false,loop:true,dimensions:[24,24,56],fps:12,frames:[{file:'frame_000.bin',sha256:'a'.repeat(64)}],
  fieldScales:[5,1,2],worldLower:[-.3,-.3,-.05],worldUpper:[.3,.3,1.35],nominalLength:1.3};
 assert.equal(validateSprayMetadata(meta),24*24*56*4);
 for(const bad of [{emission:true},{dimensions:[0,24,56]},{fps:NaN},{worldUpper:[0,0,-1]},
  {frames:[{file:'../private.bin',sha256:'a'.repeat(64)}]},{frames:[{file:'frame_000.bin',sha256:'wrong'}]}])
  assert.throws(()=>validateSprayMetadata({...meta,...bad}));
 assert.equal(sprayEnvelope({active:true,simTime:2,lastActiveTime:null}),1);
 assert.equal(sprayEnvelope({active:false,simTime:2,lastActiveTime:null}),0);
 assert.ok(Math.abs(sprayEnvelope({active:false,simTime:2.2,lastActiveTime:2})-.5)<1e-10);
 assert.equal(sprayEnvelope({active:false,simTime:3,lastActiveTime:2}),0);
});

test('display payload only replaces fallback after valid metadata and a successful model load',async()=>{
 const valid={schema:'go2-fire-payload-v1',scale:.45,triangleCount:29928,
  gimbalPivot:[.076,.14,0],nozzleTip:[.185,.152,0],
  textures:['baseColorTexture','metallicRoughnessTexture','normalTexture'].map(name=>({name,width:1024,height:1024}))};
 const model={};
 assert.deepEqual(await loadDisplayPayload(async()=>valid,async()=>model),{metadata:valid,entity:model});
 let loads=0;
 assert.equal(await loadDisplayPayload(async()=>null,async()=>{loads++;}),null);
 assert.equal(loads,0);
 assert.equal(await loadDisplayPayload(async()=>valid,async()=>{throw Error('missing');}),null);
 assert.equal(validatePayloadMetadata(valid),valid);
 assert.throws(()=>validatePayloadMetadata({...valid,triangleCount:0}),/invalid Go2 fire payload/);
 assert.throws(()=>validatePayloadMetadata({...valid,nozzleTip:[NaN,0,0]}),/invalid Go2 fire payload/);
 assert.throws(()=>validatePayloadMetadata({...valid,textures:valid.textures.slice(0,2)}),/invalid Go2 fire payload/);
});
function act(e,a){const result=e.command(a);while(e.pending&&!e.done)e.step();return result;}
function imageInput(e){
 const base=new URL('../../outputs/fire_episode_v2/',import.meta.url),row=JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').split('\n')[0]);
 const assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
 const packets=row.input.packets.map(p=>({...p,tick:e.tick,simTime:e.time,image:p.valid?'data:image/png;base64,'+fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64'):null}));
 return candidateInput(e.proprioception(),packets,[],e.candidates());
}
test('commander sends a current public allowlist and enforces two directives per episode',async()=>{
 const e=make(),input={...imageInput(e),episodeId:'semantic-test',scenario:'hidden',config:{abnormal:true},
  sentinel:{triggerReason:'fixed-rgb-anomaly',triggerSimTime:0,warmChangePixels:820,abnormal:true}};
 const config={...JSON.parse(fs.readFileSync(new URL('./model-config.json',import.meta.url))),maxCallsPerServerSession:3};
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'commander-test-'));
 let sent=0;
 const body={choices:[{finish_reason:'stop',message:{content:'{"directive":"inspect_target","target":"tv"}'}}]};
 const visual={directive:'delegate_suppress_visual',sensor:'fixed-rgb',point:[.82,.37]};
 const anchor=[4.9,.8,-3.7];
 const gateway=new CommanderGateway({nav,geometry,config,traceDirectory:directory,apiKey:'unit-test-credential',
  fetchImpl:async(_,request)=>{
   sent++;
   const sections=JSON.parse(request.body).messages[1].content;
   const metadata=JSON.parse(sections[0].text);
   assert.deepEqual(Object.keys(metadata),['protocol','packets','proprioception','map','sentinel']);
   assert.deepEqual(metadata.sentinel,{triggerReason:'fixed-rgb-anomaly',triggerSimTime:0,warmChangePixels:820});
   assert.equal(sections.filter(row=>row.type==='image_url'&&row.image_url.detail==='high').length,3);
   assert.ok(!sections[0].text.includes('semantic-test')&&!sections[0].text.includes('abnormal'));
   if(sent===1) assert.deepEqual(metadata.map.targets.map(({id})=>id),['tv','stove']);
   else{
    assert.equal(metadata.proprioception.cameraTarget,'visual_target_1');
    assert.deepEqual(metadata.map.targets.at(-1),{id:'visual_target_1',position:anchor});
   }
   const action=sent===1?visual:{directive:'delegate_suppress',target:'visual_target_1'};
   return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(action)}}]}));
  }});
 try{
  assert.throws(()=>parseDirective(body,[{id:'table'}]),/unmapped/);
  assert.throws(()=>parseDirective({choices:[{finish_reason:'stop',message:{content:
   '{"directive":"delegate_suppress","target":"tv","duration":5}'}}]},[{id:'tv'}]),/invalid/);
  assert.throws(()=>gateway.cleanInput({...input,visualTargetAnchor:anchor}),/invalid public visual target anchor/);
  assert.deepEqual((await gateway.decide(input)).action,visual);
  act(e,{type:'wait',duration:2});
  const current=imageInput(e);
  const near={...input,...current,proprioception:{...current.proprioception,cameraTarget:'visual_target_1'},visualTargetAnchor:anchor};
  assert.deepEqual((await gateway.decide(near)).action,{directive:'delegate_suppress',target:'visual_target_1'});
  await assert.rejects(gateway.decide(input),/episode request budget/);
  assert.equal(sent,2);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('commander accepts a normalized unmapped visual fire point and rejects malformed coordinates',()=>{
 const body=content=>({choices:[{finish_reason:'stop',message:{content}}]});
 assert.deepEqual(parseDirective(body('{"directive":"delegate_suppress_visual","sensor":"fixed-rgb","point":[0.82,0.37]}'),[]),
  {directive:'delegate_suppress_visual',sensor:'fixed-rgb',point:[.82,.37]});
 for(const text of ['{"directive":"delegate_suppress_visual","sensor":"thermal","point":[0.5,0.5]}',
  '{"directive":"delegate_suppress_visual","sensor":"robot-rgb","point":[1.1,0.5]}',
  '{"directive":"delegate_suppress_visual","sensor":"robot-rgb","point":[0.5,0.5],"target":"tv"}'])
  assert.throws(()=>parseDirective(body(text),[]),/visual suppression point/);
});
test('new mapped target accepts only current candidates and requires two suppression doses with exact replay',()=>{
 const file=new URL('../../outputs/fire_app_demo/visual-geometry.bin',import.meta.url);
 const bytes=fs.readFileSync(file);
 const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),
  JSON.parse(fs.readFileSync(new URL('visual-geometry.json',file))));
 const {config,seed}=getOodCase('OOD02');
 const extended=extendOodGeometry(geometry,config,depth);
 const e=new OodEpisode(nav,extended,config,seed,'ood-test');
 assert.deepEqual(Object.keys(extended.targets),['tv','stove','table']);
 assert.equal(e.cameraTarget,'tv');
 assert.equal(validateAction({type:'suppress',target:'table',duration:5},e.candidates()),null);
 assert.equal(validateAction({type:'suppress',target:'table',duration:5},make().candidates()),'unknown-target');
 act(e,{type:'wait',duration:12});
 const work=e.candidates().candidates.find(candidate=>candidate.target==='table'&&candidate.role==='work');
 assert.ok(work);
 act(e,{type:'moveTo',viewpoint:work.id});
 assert.equal(e.cameraTarget,'table');
 for(let count=1;count<=2;count++){
  assert.ok(act(e,{type:'suppress',target:'table',duration:5}).ok);
  assert.equal(e.extinguishedAt!==null,count===2);
 }
 act(e,{type:'report',conclusion:'unresolved'});
 assert.deepEqual(replayCandidates(e.export(),nav,extended,OodEpisode).state(),e.state());
});
test('OOD03 starts without a fire target, registers only a depth-projected public anchor, and replays the registration exactly',()=>{
 const file=new URL('../../outputs/fire_app_demo/visual-geometry.bin',import.meta.url),bytes=fs.readFileSync(file);
 const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),
  JSON.parse(fs.readFileSync(new URL('visual-geometry.json',file))));
 const {config,seed}=getOodCase('OOD03'),episode=new OodEpisode(nav,geometry,config,seed,'ood03-replay');
 assert.deepEqual(episode.candidates().targets.map(row=>row.id),['tv','stove']);
 const packet={valid:true,width:960,height:540,fov:65,near:.025,far:25,
  pose:{position:[5.3,3,-3.1],target:[5.4,.95,-3.1]}};
 const opaqueBoxes=[{min:[5.125,.73,-3.295],max:[5.475,.95,-2.905]}];
 const projected=groundPixel(packet,[.52,.5],depth,false,{opaqueBoxes});
 assert.equal(projected.ok,true,projected.reason);assert.ok(Math.abs(projected.anchor[1]-.95)<.01);
 const registration=visualTargetRegistration({anchor:projected.anchor,geometry,depthGeometry:depth,opaqueBoxes});
 episode.registerVisualTarget(registration);
 assert.deepEqual(episode.candidates().targets.map(row=>row.id),['tv','stove','visual_target_1']);
 act(episode,{type:'report',conclusion:'unresolved'});
 const replayed=replayCandidates(episode.export(),nav,geometry,OodEpisode);
 assert.deepEqual(replayed.state(),episode.state());assert.deepEqual(replayed.visualTargetRegistration,registration);
});
test('a visual target can be relocalized before suppression with exact navigation and heading replay',()=>{
 const {config,seed}=getOodCase('OOD03'),episode=new OodEpisode(nav,geometry,config,seed,'visual-relocalization');
 const register=(anchor,replace)=>{
  const samples=[anchor,[anchor[0]+.1,anchor[1],anchor[2]],[anchor[0],anchor[1],anchor[2]+.1]];
  episode.registerVisualTarget({id:'visual_target_1',anchor,samples,visibleByCell:geometry.cells.map(()=>[0,1,2])},{replace});
 };
 const target='visual_target_1',work=()=>episode.candidates().candidates.find(c=>c.target===target&&c.role==='work');
 register([4.3,.95,-4.1],false);
 assert.ok(act(episode,{type:'moveTo',viewpoint:work().id}).ok);
 const heading=episode.proprioception().heading;
 const corrected=[5.3,.95,-3.1];
 register(corrected,true);
 assert.notEqual(episode.proprioception().heading,heading);
 assert.deepEqual(work().lookAt,corrected);
 assert.ok(act(episode,{type:'moveTo',viewpoint:work().id}).ok);
 act(episode,{type:'report',conclusion:'unresolved'});
 const log=episode.export(),restored=replayCandidates(log,nav,geometry,OodEpisode);
 assert.equal(log.final.outcome.resourceUsed,0);
 assert.deepEqual(restored.state(),episode.state());
 assert.deepEqual(restored.events,log.events);
});
test('OOD03 spatial treatment scoring accepts an accurate projected anchor and penalizes a spatial miss',()=>{
 const {config,seed}=getOodCase('OOD03');
 const makeRegistered=(anchor,id)=>{
  const e=new OodEpisode(nav,geometry,config,seed,id),samples=[-.12,0,.12].flatMap(dx=>[-.12,0,.12].map(dz=>[anchor[0]+dx,anchor[1],anchor[2]+dz]));
  e.registerVisualTarget({id:'visual_target_1',anchor,samples,visibleByCell:geometry.cells.map(()=>samples.map((_,i)=>i))});
  act(e,{type:'wait',duration:6});const work=e.candidates().candidates.find(row=>row.target==='visual_target_1'&&row.role==='work');
  assert.ok(work);act(e,{type:'moveTo',viewpoint:work.id});return e;
 };
 const accurate=makeRegistered([5.3,.95,-3.1],'ood03-hit');assert.equal(accurate.treatmentHits('visual_target_1'),true);
 act(accurate,{type:'suppress',target:'visual_target_1',duration:1});assert.equal(accurate.misappliedResource,0);
 const offset=makeRegistered([4.3,.95,-4.1],'ood03-miss');assert.equal(offset.treatmentHits('visual_target_1'),false);
 act(offset,{type:'suppress',target:'visual_target_1',duration:1});assert.ok(offset.misappliedResource>0);assert.equal(offset.dose,0);
});
test('OOD thermal stability permits warm normal evidence and rejects changing RGB or post-application normal reports',()=>{
 const frame=tick=>({tick,valid:true,target:'tv',robot:[1,2],visibility:.5,
  thermal:{hotPixels:300,peakRelative:.65},rgb:{warmChangePixels:0,intervalWarmChangePixels:0}});
 const args={conclusion:'normal',captureTick:260,frames:[frame(200),frame(260)],history:[],initialTarget:'tv'};
 assert.equal(reviewCandidateReport(args).ok,false);
 assert.equal(reviewCandidateReport({...args,stableHeatNormal:true}).ok,true);
 args.frames[1].rgb.warmChangePixels=500;
 assert.equal(reviewCandidateReport({...args,stableHeatNormal:true}).reason,'report-current-rgb-anomaly');
 assert.equal(reviewCandidateReport({...args,stableHeatNormal:true,history:[
  {action:{type:'suppress',target:'tv'},result:{used:5}},
 ]}).reason,'report-normal-after-resource-use');
});
test('all development cases produce reachable, diverse geometric candidates without hidden labels',()=>{
 for(const row of DEVELOPMENT){const e=make(row.config),catalog=e.candidates();
  assert.ok(catalog.candidates.length>0,row.id);assert.ok(catalog.candidates.some(c=>c.target===e.target&&c.role==='work'),row.id+' work');
  for(const c of catalog.candidates){const route=nav.path(e.robot,c.position);assert.ok(route);assert.ok(route.slice(1).every((p,i)=>nav.segment(route[i],p)));assert.ok(c.geometricVisibility>=.222);
   if(c.role==='work')assert.equal(workEligibility(nav,geometry,c.position,c.target,e.screenPresent).ok,true);
  }
  assert.ok(!JSON.stringify(catalog).includes('effectiveness'));assert.ok(!JSON.stringify(catalog).includes('abnormal'));
 }
 const a=make({scenario:'tv',effectiveness:0}),b=make({scenario:'tv-benign',effectiveness:1,reignite:true});assert.deepEqual(a.candidates(),b.candidates());
});
test('map obstruction and robot position alter selection; wall-disconnected targets are not offered',()=>{
 const open=make().candidates(),blocked=make({occlusionUntil:10}).candidates();
 assert.notDeepEqual(open.candidates.map(c=>[c.position,c.geometricVisibility]),blocked.candidates.map(c=>[c.position,c.geometricVisibility]));
 assert.equal(open.candidates.some(c=>c.target==='stove'&&c.role==='work'),false);
 assert.equal(make({scenario:'stove'}).candidates().candidates.some(c=>c.target==='tv'),false);
 const shifted=generateCandidates(nav,geometry,{robot:WAYPOINTS.side,tick:0});assert.notDeepEqual(open.candidates,shifted.candidates);
 assert.equal(segmentBox([6,1,-4],[4,1,-4],SCREEN),true);assert.equal(segmentBox([6,.5,-3],[4,1,-3],SCREEN),false);
});
test('stale IDs, arbitrary coordinates and old point names cannot execute',()=>{
 const e=make(),c=e.candidates().candidates[0];assert.equal(validateAction({type:'moveTo',viewpoint:c.id},e.candidates()),null);
 act(e,{type:'wait',duration:3});assert.equal(e.command({type:'moveTo',viewpoint:c.id}).reason,'stale-or-unknown-candidate');
 for(const a of [{type:'moveTo',viewpoint:'operate'},{type:'moveTo',viewpoint:c.id,position:[1,2]}])assert.equal(e.command(a).ok,false);
 assert.equal(e.pending,null);
});
test('multiple generated work positions suppress, including outside legacy zone, and replay exactly',()=>{
 const initial=make(),choices=initial.candidates().candidates.filter(c=>c.role==='work');
 assert.ok(choices.some(c=>Math.hypot(c.position[0]-WAYPOINTS.operate[0],c.position[1]-WAYPOINTS.operate[1])>.22));
 assert.ok(choices.length>=2);
 for(const choice of choices){const e=make();assert.equal(act(e,{type:'moveTo',viewpoint:choice.id}).ok,true);assert.equal(e.cameraTarget,'tv');
  act(e,{type:'wait',duration:6});assert.equal(act(e,{type:'suppress',target:'tv',duration:5}).ok,true);assert.notEqual(e.extinguishedAt,null);
  const log=e.export(),r=replayCandidates(log,nav,geometry);assert.deepEqual(r.state(),e.state());assert.deepEqual(r.events,e.events);
 }
});
test('ineligible treatment fails without resource consumption; wait remains in place',()=>{
 const e=make(),before=e.resources,position=[...e.robot];assert.equal(act(e,{type:'suppress',target:'tv',duration:5}).ok,false);assert.equal(e.resources,before);
 act(e,{type:'wait',duration:3});assert.deepEqual(e.robot,position);
 const log=e.export();log.candidateGeometry={...geometry,cameraHeight:10};assert.throws(()=>replayCandidates(log,nav,geometry),/geometry mismatch/);
});
test('display timestep partitions, timeout and thermal integration retain deterministic replay',()=>{
 const a=make({duration:4}),b=make({duration:4});
 for(const e of [a,b])e.command({type:'wait',duration:10});
 a.advance(4);for(let i=0;i<40;i++)b.advance(.1);
 assert.deepEqual(a.state(),b.state());assert.equal(a.outcome.conclusion,'timeout');assert.ok(a.surfaceHeat.tv>0);
 assert.deepEqual(replayCandidates(a.export(),nav,geometry).state(),a.state());
 const c=make(),chosen=c.candidates().candidates[0];act(c,{type:'moveTo',viewpoint:chosen.id});
 const tampered=c.export();tampered.events.find(v=>v.type==='candidate-selected').candidate.position=[0,0];assert.throws(()=>replayCandidates(tampered,nav,geometry),/selection replay mismatch/);
});
test('an isolated free component yields an explicit empty candidate list',()=>{
 const robot=nav.point(nav.index(WAYPOINTS.start)+1),isolated=new Navigation({...nav.data,blocked:nav.data.blocked.map(()=>1)});isolated.data.blocked[isolated.index(robot)]=0;
 const result=generateCandidates(isolated,geometry,{robot,tick:0});assert.deepEqual(result.candidates,[]);assert.ok(result.targets.every(t=>t.workCandidates===0&&t.observationCandidates===0));
});
test('late candidate proposals rebind only to the same target and role in the current geometry',()=>{
 const source={candidates:[{id:'old-tv-view',target:'tv',role:'observe'}]},current={candidates:[
  {id:'far-tv-view',target:'tv',role:'observe',pathLength:3,geometricVisibility:1},
  {id:'near-tv-view',target:'tv',role:'observe',pathLength:1,geometricVisibility:.5},
  {id:'tv-work',target:'tv',role:'work',pathLength:.2,geometricVisibility:1},
 ]};
 assert.deepEqual(rebindCandidateAction({type:'moveTo',viewpoint:'old-tv-view'},source,current),{action:{type:'moveTo',viewpoint:'near-tv-view'},rebound:true,from:'old-tv-view',to:'near-tv-view'});
 assert.equal(rebindCandidateAction({type:'moveTo',viewpoint:'missing'},source,current),null);
});
test('candidate gateway recomputes geometry, preserves only three sensors and validates current output IDs',async()=>{
 const e=make(),input=imageInput(e),config={baseUrl:'https://example.invalid',model:'test',reasoningEffort:'low',maxCompletionTokens:1024,timeoutMs:1000,maxCallsPerServerSession:2,maxCallsPerEpisode:2};
 let sent;const chosen=e.candidates().candidates[0],gateway=new CandidateGateway({nav,geometry,config,apiKey:'test-secret',traceDirectory:fs.mkdtempSync(path.join(os.tmpdir(),'candidate-test-')),
  fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'moveTo',viewpoint:chosen.id})}}]}));}});
 input.secret='hidden';const preview=gateway.inspect(input);assert.equal(gateway.calls,0);assert.equal(preview.attachments.length,3);assert.ok(!preview.metadataText.includes('hidden'));
 const reply=await gateway.decide(input);assert.equal(reply.ok,true);assert.equal(reply.inspection.requestSha256,preview.requestSha256);assert.equal(sent.messages[1].content.filter(c=>c.type==='image_url').length,3);
 const tampered=structuredClone(input);tampered.map.candidates.candidates[0].position=[0,0];assert.throws(()=>gateway.inspect(tampered),/snapshot mismatch/);
 const extra=structuredClone(input);extra.packets.push({...input.packets[0],sensorId:'spectator'});assert.throws(()=>gateway.inspect(extra),/three/);
 assert.throws(()=>parseCandidateAction({choices:[{finish_reason:'stop',message:{content:'{"type":"moveTo","viewpoint":"operate"}'}}]},e.candidates()),/candidate/);
 input.history=[{tick:0,action:{type:'moveTo',viewpoint:chosen.id},result:{ok:true,reason:'arrived',action:'moveTo'}}];assert.equal(gateway.cleanInput(input).history[0].action.viewpoint,chosen.id);
});
test('survey plans are bounded and their timestamped views remain historical request evidence',async()=>{
 const e=make(),old=imageInput(e);act(e,{type:'wait',duration:3});const input=imageInput(e);input.recentViews=[{tick:old.packets[0].tick,packets:old.packets}];
 input.history=[{tick:old.packets[0].tick,action:{type:'survey',targets:['tv','stove']},result:{ok:true,reason:'survey-complete',action:'survey'}}];
 assert.equal(validateAction({type:'survey',targets:['tv','stove']}),null);
 for(const action of [{type:'survey',targets:[]},{type:'survey',targets:['tv','tv']},{type:'survey',targets:['tv','stove','tv']},{type:'survey',targets:['wall']}])assert.match(validateAction(action),/survey/);
 let sent;const config={baseUrl:'https://example.invalid',model:'test',reasoningEffort:'low',maxCompletionTokens:1024,timeoutMs:1000,maxCallsPerServerSession:2,maxCallsPerEpisode:2};
 const gateway=new CandidateGateway({nav,geometry,config,apiKey:'test-secret',traceDirectory:fs.mkdtempSync(path.join(os.tmpdir(),'candidate-test-')),
  fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({type:'survey',targets:['tv','stove']})}}]}));}});
 const reply=await gateway.decide(input);assert.equal(reply.ok,true);assert.deepEqual(reply.action,{type:'survey',targets:['tv','stove']});
 assert.equal(sent.messages[1].content.filter(c=>c.type==='image_url').length,6);assert.equal(reply.inspection.attachments.filter(a=>a.group==='history-0').length,3);
 assert.deepEqual(sent.messages[1].content.filter(c=>c.type==='image_url').map(c=>c.image_url.detail),
  ['high','high','high','low','low','low']);
 assert.deepEqual(reply.inspection.attachments.map(a=>a.detail),['high','high','high','low','low','low']);
 const stale=structuredClone(input);stale.recentViews[0].tick=input.proprioception.tick;stale.recentViews[0].packets.forEach(p=>{p.tick=input.proprioception.tick;p.simTime=input.proprioception.simTime;});assert.throws(()=>gateway.inspect(stale),/recent view time/);
 const malformed=structuredClone(input);malformed.recentViews[0].packets[1].sensorId='spectator';assert.throws(()=>gateway.inspect(malformed),/sensor order/);
});
test('local survey executor replans every target, captures each arrival, and stops on failed navigation',async()=>{
 const e=make(),candidateRevisions=[],observed=[];
 const result=await executeSurvey({targets:['tv','stove'],getCandidates:()=>{const c=e.candidates();candidateRevisions.push(c.revision);return c.candidates;},
  move:action=>Promise.resolve(act(e,action)),observe:async()=>{const tick=e.tick;observed.push(tick);return ['fixed-rgb','robot-rgb','robot-thermal'].map(sensorId=>({sensorId,tick,simTime:tick*.05,valid:false,image:null}));}});
 assert.equal(result.ok,true);assert.equal(result.steps.length,2);assert.equal(result.views.length,2);assert.deepEqual(result.views.map(v=>v.tick),observed);
 assert.equal(new Set(candidateRevisions).size,2);assert.ok(candidateRevisions[0]!==candidateRevisions[1]);
 let moves=0;const stopped=await executeSurvey({targets:['tv','stove'],getCandidates:()=>e.candidates().candidates,
  move:async()=>{moves++;return {ok:false,reason:'blocked'};},observe:async()=>{throw Error('must not observe after failed move');}});
 assert.equal(stopped.ok,false);assert.equal(stopped.reason,'blocked');assert.equal(stopped.views.length,0);assert.equal(moves,1);
 const unreachable=await executeSurvey({targets:['tv'],getCandidates:()=>[],move:async()=>({ok:true}),observe:async()=>[]});assert.equal(unreachable.reason,'no-observation-candidate:tv');
});

const suppressionPlan={type:'suppressAndVerify',target:'tv',duration:5,verifySeconds:10};
test('delegate handoff chooses the current target work point and falls back to survey only without one',()=>{
 const candidates=[{id:'observe-tv',target:'tv',role:'observe'},{id:'work-tv',target:'tv',role:'work'}];
 assert.deepEqual(delegateHandoffAction({target:'tv',canWork:()=>({ok:false}),candidates}),{type:'moveTo',viewpoint:'work-tv'});
 assert.deepEqual(delegateHandoffAction({target:'tv',canWork:()=>({ok:false}),candidates:candidates.slice(0,1)}),{type:'survey',targets:['tv']});
 assert.equal(delegateHandoffAction({target:'tv',canWork:()=>({ok:true}),candidates}),null);
});
test('public thermal repeat requires four seconds, persistent heat, visibility and remaining resource',()=>{
 const frames=[0,40,80].map(tick=>({tick,valid:true,target:'tv',visibility:.8,thermal:{hotPixels:30,peakRelative:.3}}));
 const args={target:'tv',elapsedSeconds:4,resources:1,frames};
 assert.equal(publicThermalNeedsRepeat(args),true);
 for(const overrides of [{elapsedSeconds:2},{resources:.99},{target:'other'}])
  assert.equal(publicThermalNeedsRepeat({...args,...overrides}),false);
 for(const change of [{valid:false},{visibility:.1},{thermal:{hotPixels:0,peakRelative:.3}},{thermal:{hotPixels:20,peakRelative:.2}}])
  assert.equal(publicThermalNeedsRepeat({...args,frames:[frames[0],{...frames[1],...change},frames[2]]}),false);
});
function planHarness(e,overrides={}){
 const commands=[];
 const dependencies={action:suppressionPlan,proprioception:()=>e.proprioception(),getCandidates:()=>e.candidates().candidates,
  canWork:target=>e.canSuppress(target),act:async action=>{
   commands.push(action.type);
   const issued=act(e,action);
   return issued.ok?e.lastResult:issued;
  },
  observe:async()=>{
   const packets=['fixed-rgb','robot-rgb','robot-thermal'].map(sensorId=>({
    episodeId:e.id,sensorId,tick:e.tick,simTime:e.time,valid:false,image:null}));
   e.recordObservation(packets);
   return packets;
  },...overrides};
 return {commands,execute:()=>executeCandidatePlan(dependencies)};
}
test('suppression plan moves to work, consumes bounded resources and samples at exact primitive boundaries',async()=>{
 const e=make();act(e,{type:'wait',duration:6});
 const {commands,execute}=planHarness(e),result=await execute();
 assert.equal(result.ok,true);
 assert.deepEqual(commands,['moveTo','suppress','wait','wait']);
 assert.equal(result.views[0].tick,result.steps[1].finishedTick);
 assert.equal(result.views[2].tick-result.views[0].tick,200);
 assert.equal(result.views[2].tick-result.views[1].tick,40);
 assert.ok(result.views.every(v=>v.packets.length===3&&v.packets.every(p=>p.tick===v.tick&&p.simTime===v.tick*.05)));
 assert.ok(Math.abs(e.proprioception().resources-13)<1e-9);
 assert.equal(e.commands.some(c=>c.action.type==='suppressAndVerify'),false);
 const restored=replayCandidates(e.export(),nav,geometry);
 assert.deepEqual(restored.state(),e.state());
 assert.deepEqual(restored.events,e.events);
 assert.deepEqual(restored.observations,e.observations);
});

test('suppression plan fails early for an unreachable pose, insufficient resources, or changed work geometry',async()=>{
 for(const [e,overrides,expected] of [
  [make(),{getCandidates:()=>[]},'no-reachable-work-candidate'],
  [make({resource:4}),{},'insufficient-resource-for-duration'],
  [make({scenario:'stove'}),{},'no-reachable-work-candidate'],
 ]){
  const {commands,execute}=planHarness(e,overrides);
  assert.equal((await execute()).reason,expected);
  assert.deepEqual(commands,[]);
 }
 const e=make(),{commands,execute}=planHarness(e,{canWork:()=>({ok:false,reason:'work-line-of-sight-unavailable'})});
 assert.equal((await execute()).reason,'work-line-of-sight-unavailable');
 assert.deepEqual(commands,['moveTo']);
 assert.equal(e.resources,18);
 for(const action of [{...suppressionPlan,target:'wall'},{...suppressionPlan,duration:16},
  {...suppressionPlan,verifySeconds:3},{...suppressionPlan,duration:NaN},{...suppressionPlan,extra:1}]){
  assert.ok(validateAction(action));
 }
 assert.equal(make().command(suppressionPlan).reason,'requires-local-executor');
});

test('observation windows produce synchronized middle and final samples with no hierarchical prefetch',async()=>{
 const e=make(),action={type:'wait',duration:12};
 const {execute,commands}=planHarness(e,{action}),result=await execute();
 assert.deepEqual(commands,['wait','wait']);
 assert.deepEqual(result.views.map(v=>v.tick),[120,240]);
 for(const type of ['survey','suppressAndVerify','wait','moveTo','suppress'])assert.equal(canPrefetchCandidate({type},'B'),false);
 assert.equal(canPrefetchCandidate(action,'A'),true);
 assert.deepEqual(replayCandidates(e.export(),nav,geometry).state(),e.state());
});

test('optional public observation callback stops waits at the first two-second confirmed sample',async()=>{
 const e=make(),action={type:'wait',duration:6};let checks=0;
 const {commands,execute}=planHarness(e,{action,onPublicObservation:async({phase,elapsedSeconds})=>{
  assert.equal(phase,'wait');checks++;return elapsedSeconds>=2?{stop:true,reason:'public-controlled-review-ready'}:null;
 }});
 const result=await execute();
 assert.equal(result.ok,true);assert.equal(result.reason,'public-controlled-review-ready');
 assert.deepEqual(commands,['wait']);assert.equal(checks,1);assert.equal(e.tick,40);assert.equal(result.views.length,1);
});

test('optional public observation callback checks suppression at two-second steps and permits early repeat after four seconds',async()=>{
 const e=make();act(e,{type:'wait',duration:6});let elapsedSeen=[];
 const {commands,execute}=planHarness(e,{onPublicObservation:async({phase,elapsedSeconds})=>{
  if(phase==='suppressAndVerify'){elapsedSeen.push(elapsedSeconds);if(elapsedSeconds>=4)return {stop:true,reason:'public-thermal-remains-hot'};}
  return null;
 }});
 const result=await execute();
 assert.equal(result.ok,true);assert.equal(result.reason,'public-thermal-remains-hot');
 assert.deepEqual(elapsedSeen,[2,4]);assert.deepEqual(commands,['moveTo','suppress','wait','wait']);
 assert.equal(result.steps.at(-1).finishedTick-result.steps.find(step=>step.action.type==='suppress').finishedTick,80);
});

test('15-second report delay refreshes a matching public pair and rejects occlusion, renewed heat or conflicting work',async()=>{
 const action={type:'report',conclusion:'controlled'};
 const cold=tick=>({tick,valid:true,robot:[1,2],target:'tv',visibility:1,screenPresent:false,referenceScreenPresent:false,rgb:{warmChangePixels:0},
  thermal:{hotPixels:0,peakRelative:.02}});
 const history=[{action:suppressionPlan,finishedTick:120,result:{steps:[{action:{type:'suppress'},finishedTick:50,result:{used:5}}]}}];
 const readings=[cold(70),cold(120)];
 const input={conclusion:action.conclusion,captureTick:120,initialTarget:'tv',frames:readings,history};
 assert.equal(legacyProposalExpired(action,300,'A'),true);
 assert.equal(legacyProposalExpired(action,300,'B'),false);
 let tick=420;
 const result=await confirmCandidateReport({observe:async()=>readings.push(cold(tick)),review:()=>reviewCandidateReport(input),
  wait:async action=>{assert.deepEqual(action,{type:'wait',duration:2});tick+=40;return {ok:true};}});
 assert.deepEqual(result.observationTicks,[420,460]);
 assert.equal(reviewCandidateReport({...input,conflictingAction:true}).reason,'report-conflicting-action-since-capture');
 assert.equal(reviewCandidateReport({...input,frames:[...readings,{...cold(480),visibility:0}]}).reason,'report-target-surface-not-observable');
 assert.equal(reviewCandidateReport({...input,frames:[...readings,{...cold(480),valid:false}]}).reason,'report-current-sensors-unavailable');
 assert.equal(reviewCandidateReport({...input,frames:[...readings,{...cold(480),thermal:{hotPixels:50}}]}).reason,'report-current-surface-still-hot');
 assert.equal(reviewCandidateReport({...input,frames:[cold(480)]}).reason,'report-missing-spaced-observations');
});

test('known removed-screen RGB baseline is discounted only after spaced stable public frames and cool observable thermal evidence',()=>{
 const frame=(tick,screenPresent,overrides={})=>({tick,valid:true,robot:[1,2],target:'tv',visibility:1,
  screenPresent,referenceScreenPresent:true,rgb:{warmChangePixels:900,warmChangeDelta:10,intervalWarmChangePixels:0},
  thermal:{hotPixels:0,peakRelative:.02},...overrides});
 const frames=[{...frame(0,true),rgb:{warmChangePixels:0,warmChangeDelta:0,intervalWarmChangePixels:0}},
  frame(180,false),frame(240,false)];
 const input={conclusion:'normal',captureTick:240,initialTarget:'tv',referenceScreenPresent:true,frames,history:[]};
 const adjusted=reviewCandidateReport(input);
 assert.equal(adjusted.ok,true);assert.equal(adjusted.fixedRgbOcclusionAdjusted,true);
 const hot=[...frames.slice(0,2),frame(240,false,{thermal:{hotPixels:30,peakRelative:.2}})];
 assert.equal(reviewCandidateReport({...input,frames:hot}).reason,'report-current-surface-still-hot');
 const unstable=[...frames.slice(0,2),frame(240,false,{rgb:{warmChangePixels:900,warmChangeDelta:300,intervalWarmChangePixels:300}})];
 assert.equal(reviewCandidateReport({...input,frames:unstable}).reason,'report-current-rgb-anomaly');
 const blocked=[frames[0],frame(240,true)];
 assert.equal(reviewCandidateReport({...input,frames:blocked}).reason,'report-current-rgb-anomaly');
});

test('candidate gateway confines group A to atomic actions and group C recomputes image-only summaries',()=>{
 const e=make(),input=imageInput(e),gateway=new CandidateGateway({nav,geometry});
 input.experimentGroup='A';
 assert.match(gateway.inspect(input).systemPrompt,/wait/);
 assert.doesNotMatch(gateway.inspect(input).systemPrompt,/survey|suppressAndVerify/);
 assert.throws(()=>parseCandidateAction({choices:[{finish_reason:'stop',message:{content:JSON.stringify(suppressionPlan)}}]},e.candidates(),'A'),/unavailable/);
 input.experimentGroup='B';
 input.history=[{tick:0,action:suppressionPlan,result:{ok:true,reason:'complete',action:suppressionPlan.type}}];
 assert.deepEqual(gateway.cleanInput(input).history[0].action,suppressionPlan);
 assert.equal(gateway.cleanInput(input).surfaceThermalPixels,undefined);
 const past=structuredClone(input.packets);
 act(e,{type:'wait',duration:3});
 const withSummary=imageInput(e);
 withSummary.experimentGroup='C';
 withSummary.recentViews=[{tick:0,packets:past}];
 withSummary.fixedRgbReference={...past[0],screenPresent:e.candidates().screenPresent};
 withSummary.referenceScreenPresent=past[0].screenPresent??e.candidates().screenPresent;
 withSummary.surfaceThermalPixels={injectedLabel:'must not cross'};
 const clean=gateway.cleanInput(withSummary);
 assert.equal(clean.surfaceThermalPixels.current.tick,60);
 assert.equal(clean.surfaceThermalPixels.history[0].tick,0);
 assert.equal(clean.surfaceThermalPixels.current.valid,true);
 assert.equal(typeof clean.surfaceThermalPixels.current.peakRelative,'number');
 assert.equal(clean.fixedRgbChangePixels.current.warmChangePixels,0);
 assert.equal(clean.fixedRgbChangePixels.history[0].blueChangePixels,0);
 assert.equal(gateway.inspect(withSummary).attachments.length,6);
 assert.doesNotMatch(gateway.inspect(withSummary).metadataText,/fixedRgbReference|data:image\/png/);
 assert.doesNotMatch(gateway.inspect(withSummary).metadataText,/injectedLabel|must not cross/);
});

test('public verification status matches clearance evidence and is allowlisted on the wire',()=>{
 const cold=tick=>({tick,valid:true,robot:[1,2],target:'tv',visibility:1,screenPresent:false,rgb:{warmChangePixels:0},
  thermal:{hotPixels:0,peakRelative:.02}});
 const e=make(),gateway=new CandidateGateway({nav,geometry});
 act(e,{type:'wait',duration:12});
 const input=imageInput(e),frames=[cold(180),cold(240)];
 input.referenceScreenPresent=false;
 const status=candidateVerificationStatus({tick:240,frames,history:[],initialTarget:'tv',referenceScreenPresent:false});
 assert.deepEqual(status,{elapsedSimSeconds:12,normalWindowReached:true,observationTick:240,suppressionCount:0,
  screenPresent:false,referenceScreenPresent:false,fixedRgbOcclusionAdjusted:false,
  conclusion:'normal',spacedCoolOrNormalPairReady:true,reason:'public-evidence-confirmed',observationTicks:[180,240]});
 const occluded=[frames[0],{...frames[1],visibility:0}];
 assert.equal(candidateVerificationStatus({tick:240,frames:occluded,history:[],initialTarget:'tv'}).reason,'target-surface-not-observable');
 input.verificationStatus={...status,elapsedSimSeconds:999,normalWindowReached:false,secretTruth:'hidden'};
 assert.deepEqual(gateway.cleanInput(input).verificationStatus,status);
 const bad={...input,verificationStatus:{...status,observationTicks:[201,240]}};
 assert.throws(()=>gateway.cleanInput(bad),/verification pair/);
 input.experimentGroup='A';
 const inspection=gateway.inspect(input);
 assert.equal(JSON.parse(inspection.metadataText).verificationStatus,undefined);
 assert.deepEqual(inspection.attachments.map(a=>a.detail),['high','high','high']);
});
