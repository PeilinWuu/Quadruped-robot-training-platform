import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {hash,requestBody} from './model-gateway.mjs';
import {Navigation} from './episode-v2.mjs';
import {VisualGeometry} from './visual-geometry.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),out=path.join(root,'outputs/fire_app_demo'),read=p=>JSON.parse(fs.readFileSync(p));
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json'))),geometry=read(path.join(out,'candidate-geometry.json'));
const bytes=fs.readFileSync(path.join(out,'visual-geometry.bin')),depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),read(path.join(out,'visual-geometry.json')));
const results=[];
for(const name of fs.readdirSync(path.join(out,'runs'))){
 const dir=path.join(out,'runs',name),logPath=path.join(dir,'episode.json');if(!fs.existsSync(logPath))continue;const log=read(logPath);if(log.schema!=='fire-episode-visual-v1')continue;
 // Reproduce each run with the exact saved implementation, including receipt revisions.
 for(const [name,sha]of Object.entries(log.implementation))assert.equal(hash(fs.readFileSync(path.join(dir,'source',name))),sha);
 const {replayVisual}=await import(pathToFileURL(path.join(dir,'source/visual-episode.mjs')));
 const replay=replayVisual(log,nav,geometry,depth);assert.deepEqual(replay.state(),log.final);assert.deepEqual(replay.events,log.events);
 for(const p of log.observations)if(p.valid)assert.equal(hash(fs.readFileSync(path.join(dir,p.image.file))),p.image.sha256);
 const calls=[];
 for(const call of log.modelRun?.calls??[]){
  const trace=read(path.join(out,'visual_model_calls',call.callId+'.json')),input=structuredClone(trace.input);
  assert.equal(input.protocol,'fire-policy-visual-v1');assert.equal(input.packets.length,3);assert.ok(!input.map.candidates);
  for(const p of input.packets)if(p.valid){const stored=log.observations.find(o=>o.sensorId===p.sensorId&&o.tick===p.tick&&o.image?.sha256===p.image.sha256);assert.ok(stored);p.image='data:image/png;base64,'+fs.readFileSync(path.join(dir,stored.image.file)).toString('base64');}
  const request=requestBody(input,read(path.join(dir,'source/model-config.json')),fs.readFileSync(path.join(dir,'source/visual-prompt.txt'),'utf8'));assert.equal(hash(JSON.stringify(request)),trace.requestSha256);
  const step=log.policySteps.find(s=>s.modelCallId===call.callId);assert.ok(step);assert.deepEqual(step.observationIndices.map(i=>log.observations[i].tick),input.packets.map(p=>p.tick));
  calls.push({callId:call.callId,action:call.action,latencyMs:call.latencyMs,captureTick:call.captureTick,decisionTick:call.decisionTick,history:input.history.length,requestHashVerified:true});
 }
 results.push({name,caseId:log.suite.caseId,commands:log.commands.length,images:log.observations.filter(p=>p.valid).length,simTime:log.final.simTime,position:log.final.robot,
  sourceSnapshotVerified:true,fullEventReplayVerified:true,imageHashesVerified:true,calls,groundings:log.events.filter(e=>e.type==='visual-grounding').map(e=>({tick:e.tick,ok:e.grounding.ok,reason:e.grounding.reason,position:e.grounding.position,pathLength:e.grounding.pathLength})),outcome:log.final.outcome});
}
fs.mkdirSync(path.join(out,'visual-verification'),{recursive:true});fs.writeFileSync(path.join(out,'visual-verification/run-audit.json'),JSON.stringify(results,null,2));
console.log(JSON.stringify(results.map(r=>({run:r.name,caseId:r.caseId,calls:r.calls.length,images:r.images,replay:r.fullEventReplayVerified,conclusion:r.outcome?.conclusion??'active'})),null,2));
