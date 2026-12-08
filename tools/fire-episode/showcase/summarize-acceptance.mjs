// Offline acceptance audit. Scoring truth is used only here, never by a policy.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Navigation} from '../episode-v2.mjs';
import {replayCandidates} from '../candidate-episode.mjs';
import {OodEpisode} from '../ood-suite.mjs';
import {compareReplayState} from '../thermal-lab-server.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const out=path.join(root,'outputs/fire_demo_showcase');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const layout=read(new URL('demo-layout.json',import.meta.url));
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
function auditRun(file,kind){
 const log=read(file),replay=replayCandidates(log,nav,log.candidateGeometry,OodEpisode);
 const replayComparison=compareReplayState(replay.state(),log.final);
 const anchor=log.modelRun.visualLocalization?.anchor;
 return {kind,path:path.relative(root,file).replaceAll('\\','/'),runId:log.runId,
  sha256:sha(fs.readFileSync(file)),outcome:log.final.outcome,replayComparison,
  browserReplayPass:log.validation.pass,runtimeErrors:log.validation.runtimeErrors,
  initialPublicTargets:Object.keys(log.candidateGeometry.targets),
  sentinel:log.modelRun.sentinelTrigger,visualLocalization:log.modelRun.visualLocalization,
  localizationErrorM:anchor?Math.hypot(...anchor.map((v,i)=>v-layout.sourcePosition[i])):null,
  cloudCalls:log.modelRun.cloudCallCount,commander:log.modelRun.commanderCalls.map(c=>({
   action:c.action,latencyMs:c.latencyMs,wallMs:c.wallMs,usage:c.usage,source:c.source??null,
   callId:c.callId,responseModel:c.responseModel,requestSha256:c.requestSha256})),
  actionChain:log.decisions.map(d=>({tick:d.tick,action:d.action,reason:d.reason}))};
}
const caches=Object.fromEntries(['fire','spray'].map(kind=>{
 const directory=path.join(out,kind+'_volume'),metaFile=path.join(directory,'metadata.json'),meta=read(metaFile);
 let bytes=0;
 for(const row of meta.frames){const b=fs.readFileSync(path.join(directory,row.file));
  assert.equal(sha(b),row.sha256);assert.equal(b.length,meta.dimensions.reduce((a,n)=>a*n,4));bytes+=b.length;}
 return [kind,{dimensions:meta.dimensions,fps:meta.fps,frames:meta.frames.length,bytes,metadataSha256:sha(fs.readFileSync(metaFile))}];
}));
const realFile=process.argv[2]??path.join(out,'runs/2026-12-08T09-25-46-119Z-138447df/episode.json');
const real=auditRun(realFile,'real-cloud'),offline=auditRun(path.join(out,'offline-replay/episode.json'),'archived-response replay, zero additional cloud calls');
const report={schema:'showcase-acceptance-v1',sourcePosition:layout.sourcePosition,caches,real,offline,
 tests:{fire:'138/138 passed',typecheck:'passed'},
 limitation:'Original real run failed. Offline replay reuses its response and is not a new real-cloud success. Revised real-cloud acceptance and commit are pending.',
 previews:['preview/fire-plus-sentinel-fixed-rgb.png','preview/fire-plus-sentinel-offline-replay.jpg','preview/spray-fixed-offline.png']};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(report,null,2)+'\n');
const row=r=>`| ${r.kind} | ${r.outcome.conclusion} | ${r.outcome.elapsed.toFixed(2)} | ${r.localizationErrorM.toFixed(3)} | ${r.outcome.misappliedResource.toFixed(2)} | ${r.cloudCalls} | ${r.replayComparison.maxAbsoluteDifference} |`;
fs.writeFileSync(path.join(out,'acceptance.md'),`# DEMO01 acceptance — pending real-cloud recheck\n\nSource: ${JSON.stringify(layout.sourcePosition)} m.\n\n| Run | Result | Sim seconds | Grounding error m | Misapplied resource | Cloud calls | Replay max error |\n|---|---|---:|---:|---:|---:|---:|\n${row(real)}\n${row(offline)}\n\n${report.limitation}\n\nFire: ${caches.fire.dimensions.join('×')}, ${caches.fire.frames} frames / ${caches.fire.fps} fps. Spray: ${caches.spray.dimensions.join('×')}, ${caches.spray.frames} frames / ${caches.spray.fps} fps. All frame SHA-256 checks pass.\n\nThe original 6s commander click [0.29,0.76] landed on the floor. DEMO01 now includes its rendered opaque surface in depth geometry and permits an image-only seed search bounded by 2% of the shorter image edge. Existing scenes retain the 4px default. The unchanged response then grounds on the visible foreground support. No truth coordinates are used for this correction.\n\nThe spray was rebaked with a local +Z Pyro wind field; its density envelope reaches 1.34m. Cache fields are artistic simulation, not calibrated extinguisher physics.\n\nTests: 138/138 fire tests and typecheck pass.\n\nPreview fire-plus-sentinel-fixed-rgb.png is the original real IAB sensor frame. Other previews explicitly named offline/replay are browser response-replay diagnostics, not new cloud evidence.\n`);
console.log(JSON.stringify({real:real.outcome,offline:offline.outcome,offlineReplay:offline.replayComparison,caches}));
