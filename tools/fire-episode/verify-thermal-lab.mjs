import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {hash} from './model-gateway.mjs';
import {compareReplayState,labRoot} from './thermal-lab-server.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const candidates=fs.readdirSync(labRoot).filter(n=>fs.existsSync(path.join(labRoot,n,'manifest.json'))).sort().reverse();
const selected=process.argv[2]??candidates.find(n=>read(path.join(labRoot,n,'manifest.json')).runs.length===10);
assert.ok(selected,'no complete rendered batch');
const dir=path.resolve(labRoot,selected);assert.equal(path.dirname(dir),path.resolve(labRoot));
const manifest=read(path.join(dir,'manifest.json'));
execFileSync('python',[fileURLToPath(new URL('./analyze-thermal-images.py',import.meta.url)),dir],{windowsHide:true});
const pixelReport=read(path.join(dir,'image-analysis.json'));
for(const [f,h]of Object.entries(manifest.implementation))assert.equal(hash(fs.readFileSync(path.join(dir,'source',f))),h);
for(const [f,h]of Object.entries(manifest.assets))assert.equal(hash(fs.readFileSync(path.join(root,f))),h);
const load=f=>import(pathToFileURL(path.join(dir,'source',f)).href);
const {ContextSession}=await load('context-session.mjs');
const {Navigation,replay}=await load('episode-v2.mjs');
const {replayThermal}=await load('episode-v3-thermal.mjs');
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
const config=read(path.join(dir,'source/model-config.json'));
const prompt=fs.readFileSync(path.join(dir,'source/model-prompt-v3-preview.txt'),'utf8');
const records=[],logs=new Map();let images=0,contexts=0,maxReplayDifference=0;
for(const run of manifest.runs){
  const location=path.join(dir,run.name);
  for(const [f,h]of Object.entries(run.hashes))assert.equal(hash(fs.readFileSync(path.join(location,f))),h);
  const log=read(path.join(location,'episode.json')),ledger=read(path.join(location,'ledger.json'));
  const previews=read(path.join(location,'request-previews.json')),stored=read(path.join(location,'public-contexts.json'));
  logs.set(run.name,log);
  const restored=(run.engine==='v2'?replay:replayThermal)(log,nav);
  maxReplayDifference=Math.max(maxReplayDifference,compareReplayState(restored.state(),log.final).maxAbsoluteDifference);
  const session=new ContextSession(log.runId,nav.data.sourceSha256);
  for(let i=0;i<stored.length;i++){
    if(i)session.executed(ledger.executions[i-1]);
    const packets=log.observations.slice(i*3,i*3+3).map(p=>{
      if(!p.valid)return p;const bytes=fs.readFileSync(path.join(location,p.image.file));
      assert.equal(hash(bytes),p.image.sha256);assert.equal(bytes.readUInt32BE(16),960);assert.equal(bytes.readUInt32BE(20),540);images++;
      return {...p,image:'data:image/png;base64,'+bytes.toString('base64')};
    });
    const context=session.capture({episodeId:log.runId,proprioception:stored[i].proprioception,packets});
    assert.deepEqual(context,stored[i]);assert.deepEqual(session.inspect(config,prompt),previews[i]);contexts++;
    for(const p of [...context.observations.current.packets,...context.observations.historical.flatMap(g=>g.packets)])assert.ok(p.captureTick<=context.proprioception.tick);
  }
  assert.deepEqual(session.audit(),ledger);
  records.push({condition:run.condition,engine:run.engine,captures:stored.length,
    thermalSamples:log.observations.filter(p=>p.sensorId==='robot-thermal').map(p=>({tick:p.tick,time:p.simTime,
      visiblePixels:p.cues.tv.visiblePixels,renderedMeanHeat:p.cues.tv.meanHeat,hotFraction:p.cues.tv.hotFraction,sha256:p.image.sha256}))});
}
const comparisons=manifest.conditions.map(c=>{
  const a=logs.get(c.id+'-v2'),b=logs.get(c.id+'-continuous');assert.ok(a&&b,'missing pair');
  assert.deepEqual(a.commands,b.commands);assert.deepEqual(a.events.filter(e=>e.type==='action-result'),b.events.filter(e=>e.type==='action-result'));
  const rgb=a.observations.map((p,i)=>({p,q:b.observations[i]})).filter(({p})=>p.sensorId!=='robot-thermal');
  const thermal=a.observations.map((p,i)=>({p,q:b.observations[i]})).filter(({p})=>p.sensorId==='robot-thermal');
  const pixelPairs=pixelReport.comparisons.find(p=>p.condition===c.id).rgb;
  // A few antialiased pixels can vary by one 8-bit level across GPU draws.
  // Record exact differences; reject larger or widespread differences instead of calling hashes identical.
  assert.ok(pixelPairs.every(p=>p.maxChannelDifference<=1&&p.changedPixels<=10),'RGB difference exceeds raster-roundoff allowance');
  return {condition:c.id,identicalCommandsAndReceipts:true,identicalRgbImages:rgb.filter(({p,q})=>p.image.sha256===q.image.sha256).length,
    totalRgbPairs:rgb.length,maxRgbChannelDifference:Math.max(...pixelPairs.map(p=>p.maxChannelDifference)),
    maxRgbChangedPixels:Math.max(...pixelPairs.map(p=>p.changedPixels)),
    changedThermalImages:thermal.filter(({p,q})=>p.image.sha256!==q.image.sha256).length};
});
const report={schema:'thermal-render-validation-v1',batchId:manifest.id,generatedAt:new Date().toISOString(),
  summary:{runs:manifest.runs.length,images,contexts,exactRequestPreviews:contexts,maxReplayDifference,
    replayTolerance:1e-10,providerCalls:0,trainingStarted:false,reservedExecuted:0,independentProcesses:0},
  scope:'Real PlayCanvas synthetic PNG capture and streaming public-context verification. No policy performance or calibrated thermal claim.',
  comparisons,records,manifestSha256:hash(fs.readFileSync(path.join(dir,'manifest.json'))),
  imageAnalysisSha256:hash(fs.readFileSync(path.join(dir,'image-analysis.json')))};
fs.writeFileSync(path.join(dir,'validation.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({path:dir,summary:report.summary,comparisons},null,2));
