import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DemoOrbit} from './demo-orbit.mjs';
import {demoMiddleware} from './demo-plugin.mjs';
import {ThermalEpisode,Navigation} from './episode-v3-thermal.mjs';
import {ModelGateway} from './model-gateway.mjs';
import {makePerceptionRecord,summarizeSegmentation} from './perception-adapter.mjs';
import {LocalTaskRuntime} from './local-task-runtime.mjs';
import {CandidateEpisode} from './candidate-episode.mjs';
import {executeCandidatePlan} from './candidate-executor.mjs';
import {hash} from './model-gateway.mjs';
const nav=new Navigation(JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v1/navigation.json',import.meta.url))));
test('orbit rotate/pan/zoom changes only display state and bounds distance/pitch',()=>{
 const e=new ThermalEpisode(nav,{},17),state=JSON.stringify(e.export()),o=new DemoOrbit(),initial=o.pose();
 o.rotate(50,25);o.pan(10,20);o.zoom(-100);assert.notDeepEqual(o.pose(),initial);
 for(let i=0;i<100;i++){o.rotate(0,100);o.zoom(-1000);}assert.equal(o.distance,.35);assert.equal(o.pitch,1.4);
 const focus=[1,2,3];o.focus(focus);focus[0]=99;assert.equal(o.pose().target[0],1);assert.equal(JSON.stringify(e.export()),state);
 o.reset();assert.deepEqual(o.pose(),initial);
});
test('local task handles enforce one bounded task and retain progress, completion and cancellation receipts',()=>{
 const r=new LocalTaskRuntime('episode-1'),started=r.start({type:'moveTo',viewpoint:'operate'},10,{maxDurationTicks:200});
 assert.equal(started.status,'running');assert.throws(()=>r.start({type:'wait',duration:1},10),/already running/);
 assert.equal(r.progress(35,{type:'moveTo'}).task.elapsedTicks,25);
 const done=r.finish(80,{ok:true,reason:'arrived'});assert.equal(done.status,'succeeded');assert.equal(done.elapsedTicks,70);
 r.start({type:'wait',duration:3},80,{maxDurationTicks:60});const cancelled=r.cancel(95);
 assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.receipt.reason,'operator-stop');assert.equal(r.history.length,2);
});
function request(middleware,url,body,headers={}){return new Promise((resolve,reject)=>{
 const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{url,method:body===undefined?'GET':'POST',headers:{host:'127.0.0.1:5173',origin:'http://127.0.0.1:5173','content-type':'application/json',...headers}});
 let status=200;const res={setHeader(){},writeHead(n){status=n;},end(value){resolve({status,body:value?String(value):''});}};
 Promise.resolve(middleware(req,res,()=>resolve({status:404,body:'next'}))).catch(reject);
});}
test('demo API enforces local same origin and routes unknown assets onward',async()=>{
 const middleware=demoMiddleware({gateway:{info(){return {model:'test'};}}});
 assert.equal((await request(middleware,'/fire-demo-api/model-info')).status,200);
 for(const headers of [{origin:'https://example.com'},{host:'other:5173'},{origin:'http://localhost:5173'}])assert.equal((await request(middleware,'/fire-demo-api/model-info',undefined,headers)).status,403);
 assert.equal((await request(middleware,'/fire-demo-data/../model-config.json')).status,404);
});
test('demo inspect uses exactly the three sensor images without loading credentials',async()=>{
 const base=new URL('../../outputs/fire_episode_v2/',import.meta.url);
 const row=JSON.parse(fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').split('\n')[0]);
 const assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
 const input=structuredClone(row.input);for(const p of input.packets)if(p.valid)p.image='data:image/png;base64,'+fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64');
 const gateway=new ModelGateway();gateway.credential=()=>{throw Error('must not load');};const middleware=demoMiddleware({gateway});
 const result=await request(middleware,'/fire-demo-api/model-inspect',input);assert.equal(result.status,200);
 assert.deepEqual(JSON.parse(result.body).attachments.map(a=>a.sensorId),['fixed-rgb','robot-rgb','robot-thermal']);assert.equal(gateway.calls,0);
 input.packets.push({...input.packets[0],sensorId:'spectator'});assert.equal((await request(middleware,'/fire-demo-api/model-inspect',input)).status,400);
});
test('save rejects state tampering outside position and resource fields',async()=>{
 const e=new ThermalEpisode(nav,{},17),log=e.export();log.demoVersion='fire-app-demo-v1';log.final.fields.heat=.999;
 const r=await request(demoMiddleware({gateway:{}}),'/fire-demo-api/save-run',log);assert.equal(r.status,400);assert.match(r.body,/mismatch/);
});
test('visual protocol routes to its own gateway and info without calling comparison gateways',async()=>{
 const middleware=demoMiddleware({gateway:{inspect(){throw Error('wrong fixed route');}},candidateGateway:{inspect(){throw Error('wrong candidate route');}},visualGateway:{info(){return {model:'visual-test'};},inspect(body){return {protocol:body.protocol};}}});
 const info=await request(middleware,'/fire-demo-api/model-info?navigation=visual');assert.equal(JSON.parse(info.body).model,'visual-test');
 const result=await request(middleware,'/fire-demo-api/model-inspect',{protocol:'fire-policy-visual-v1'});assert.equal(result.status,200);assert.equal(JSON.parse(result.body).protocol,'fire-policy-visual-v1');
});
test('local segmentation adapter keeps pixel evidence and observation provenance without inferring fire state',()=>{
 const result=summarizeSegmentation({model:'YOLO11n-seg',device:'0',width:100,height:100,inferenceMs:12.5,
  regions:[{confidence:.8,polygon:[[10,10],[30,10],[30,30],[10,30]]}]});
 assert.equal(result.regionCount,1);assert.equal(result.regions[0].areaPixels,400);assert.deepEqual(result.regions[0].centroid,[20,20]);
 assert.match(result.interpretation,/不判断火情类别/);
 const record=makePerceptionRecord({episodeId:'ep-1',observationId:'ep-1:4',captureTick:4,simTime:.2,sensorId:'fixed-rgb',result:{
  model:result.model,device:result.device,width:result.width,height:result.height,inferenceMs:result.inferenceMs,regions:result.regions}});
 assert.equal(record.source,'actual-local-model-inference');assert.equal(record.captureTick,4);
 assert.throws(()=>makePerceptionRecord({episodeId:'ep-1',observationId:'ep-1:4',captureTick:4,simTime:.2,sensorId:'spectator',result}),/invalid-perception-provenance/);
 assert.throws(()=>summarizeSegmentation({width:100,height:100,regions:[{confidence:.5,polygon:[[0,0],[200,0],[0,1]]}]}),/invalid-segmentation-point/);
});
test('local perception endpoint exposes actual runtime availability and validates sensor-bound image input',async()=>{
 let calls=0;const localVision={info:()=>({available:true,model:'YOLO11n-seg'}),infer:async image=>{calls++;assert.equal(image,'data:image/png;base64,YQ==');return {width:100,height:100,model:'YOLO11n-seg',device:'0',inferenceMs:3,regions:[]};},close(){}};
 const middleware=demoMiddleware({gateway:{info:()=>({model:'test'})},localVision});
 assert.equal((await request(middleware,'/fire-demo-api/local-perception-info')).status,200);
 const base={episodeId:'episode-1',observationId:'episode-1:0',captureTick:0,simTime:0,sensorId:'fixed-rgb',image:'data:image/png;base64,YQ=='};
 const result=await request(middleware,'/fire-demo-api/local-perception',base);assert.equal(result.status,200);assert.equal(JSON.parse(result.body).source,'actual-local-model-inference');assert.equal(calls,1);
 for(const body of [{...base,sensorId:'spectator'},{...base,image:'file:///secret.png'},{...base,captureTick:-1}])assert.equal((await request(middleware,'/fire-demo-api/local-perception',body)).status,400);
 assert.equal(calls,1);
});

test('local policy endpoints expose variants, accept bounded numeric public sequences, and reject malformed inputs',async()=>{
 let calls=0;const localPolicy={info:variant=>({available:true,variant}),infer:async(variant,sequence)=>{calls++;assert.equal(variant,'gru_pixel');assert.deepEqual(sequence,[[0,1]]);return {variant,probabilities:Array(11).fill(1/11),inferenceMs:2,device:'cpu'};},close(){}};
 const middleware=demoMiddleware({gateway:{},localPolicy});const info=await request(middleware,'/fire-demo-api/local-policy-info');assert.equal(info.status,200);
 assert.deepEqual(JSON.parse(info.body).variants.map(({variant})=>variant),[
  'gru_pixel','gru_pixel_yolo','mlp_ledger','mlp_reactive','gc_gru_all','gc_gru_tv_only','gc_gru_stove_only','gc_gru_yolo_all','gc_reference_tv_slots',
 ]);
 const result=await request(middleware,'/fire-demo-api/local-policy-decide',{variant:'gru_pixel',sequence:[[0,1]]});assert.equal(result.status,200);assert.equal(JSON.parse(result.body).variant,'gru_pixel');
 for(const body of [{variant:'unknown',sequence:[[0]]},{variant:'gru_pixel',sequence:[[Infinity]]},{variant:'gru_pixel',sequence:[]}])assert.equal((await request(middleware,'/fire-demo-api/local-policy-decide',body)).status,400);
 assert.equal(calls,1);
});

test('comparison save archives a hierarchical run with exact replay and hashed runtime sources',async()=>{
 const directory=fs.mkdtempSync(join(tmpdir(),'fire-comparison-'));
 fs.mkdirSync(join(directory,'runs'));
 const geometry=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_app_demo/candidate-geometry.json',import.meta.url)));
 const e=new CandidateEpisode(nav,geometry,{},17,'comparison-save');
 const action={type:'suppressAndVerify',target:'tv',duration:5,verifySeconds:10};
 const act=async primitive=>{
  const result=e.command(primitive);
  while(e.pending&&!e.done)e.step();
  return result.ok?e.lastResult:result;
 };
 await act({type:'wait',duration:6});
 const result=await executeCandidatePlan({action,proprioception:()=>e.proprioception(),canWork:target=>e.canSuppress(target),
  getCandidates:()=>e.candidates().candidates,act,observe:async()=>{
   const packets=['fixed-rgb','robot-rgb','robot-thermal'].map(sensorId=>({episodeId:e.id,tick:e.tick,simTime:e.time,sensorId,valid:false,image:null}));
   e.recordObservation(packets);return packets;
  }});
 assert.equal(result.ok,true);
 await act({type:'report',conclusion:'unresolved'});
 const log={...e.export(),demoVersion:'fire-app-demo-v1',modelRun:{comparisonRun:'D01-B',experimentGroup:'B'}};
 const middleware=demoMiddleware({comparison:{runs:['D01-B'],directory,maxCalls:8,real:false}});
 const disabled=await request(middleware,'/fire-demo-api/model-decide?run=D01-B',{protocol:'fire-policy-candidates-v1',experimentGroup:'B'});
 assert.match(disabled.body,/calls disabled/);
 const savedResponse=await request(middleware,'/fire-demo-api/save-run?run=D01-B',log);assert.equal(savedResponse.status,200,savedResponse.body);
 const run=join(directory,'runs','D01-B'),saved=JSON.parse(fs.readFileSync(join(run,'episode.json'),'utf8'));
 assert.equal(saved.replayComparison.maxAbsoluteDifference,0);
 for(const name of ['candidate-executor.mjs','survey-executor.mjs','candidate-atomic-prompt.txt','candidate-prompt.txt']){
  assert.equal(saved.implementation[name],hash(fs.readFileSync(join(run,'source',name))));
 }
 assert.equal(saved.commands.some(c=>c.action.type===action.type),false);
 assert.equal(saved.observations.length,9);
});
