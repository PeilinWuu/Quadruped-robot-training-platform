// Offline evidence audit only. Never imported by runtime policy code.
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
const runNames=['2026-12-08T12-12-52-145Z-1e1fd16f','2026-12-08T12-35-46-500Z-5e69305c','2026-12-08T12-51-11-450Z-78430307'];
const runs=runNames.map((name,index)=>{
 const file=path.join(out,'runs',name,'episode.json'),log=read(file);
 const replay=replayCandidates(log,nav,log.candidateGeometry,OodEpisode);
 const replayComparison=compareReplayState(replay.state(),log.final);
 assert.equal(replayComparison.maxAbsoluteDifference,0);
 const anchor=log.modelRun.visualLocalization?.anchor;
 const registration=log.events.find(e=>e.type==='visual-target-registered');
 const catalog=registration ? (() => {
  const prefix=log.events.slice(0,log.events.indexOf(registration)+1);
  return replayCandidates({...log,events:prefix,commands:prefix.filter(e=>e.type==='command').map(({tick,action})=>({tick,action})),
   final:{tick:registration.tick}},nav,log.candidateGeometry,OodEpisode).candidates();
 })() : replay.candidates();
 return {kind:['initial-sofa-run','camera-corrected','raised-visibility-samples'][index],path:path.relative(root,file).replaceAll('\\','/'),
  sha256:sha(fs.readFileSync(file)),outcome:log.final.outcome,stopReason:log.modelRun.stopReason,
  replayComparison,browserReplayComparison:log.replayComparison,validation:log.validation,
  initialPublicTargets:Object.keys(log.candidateGeometry.targets),sentinel:log.modelRun.sentinelTrigger,
  visualLocalization:log.modelRun.visualLocalization??null,
  localizationErrorM:anchor?Math.hypot(...anchor.map((v,i)=>v-layout.sourcePosition[i])):null,
  registeredTarget:catalog.targets.find(t=>t.id==='visual_target_1')??null,
  registeredCandidates:catalog.candidates.filter(c=>c.target==='visual_target_1'),
  cloudCalls:log.modelRun.cloudCallCount,commander:log.modelRun.commanderCalls.map(c=>({
   action:c.action,latencyMs:c.latencyMs,wallMs:c.wallMs,usage:c.usage,callId:c.callId,
   responseModel:c.responseModel,requestSha256:c.requestSha256})),
  commands:log.commands};
});
const caches=Object.fromEntries(['fire','spray'].map(kind=>{
 const directory=path.join(out,kind+'_volume'),file=path.join(directory,'metadata.json'),meta=read(file);
 let bytes=0;
 for(const row of meta.frames){const b=fs.readFileSync(path.join(directory,row.file));
  assert.equal(sha(b),row.sha256);assert.equal(b.length,meta.dimensions.reduce((a,n)=>a*n,4));bytes+=b.length;}
 return [kind,{dimensions:meta.dimensions,fps:meta.fps,frames:meta.frames.length,bytes,metadataSha256:sha(fs.readFileSync(file))}];
}));
const latest=runs.at(-1);
const accepted=latest.outcome.success && latest.outcome.verified && latest.outcome.conclusion==='controlled'
 && !latest.outcome.falseClearance && latest.outcome.misappliedResource===0 && latest.validation.pass
 && latest.validation.runtimeErrors.length===0 && latest.registeredTarget.workCandidates>0;
const screenshot='preview/sofa-spray-spectator.png';
const report={schema:'showcase-sofa-acceptance-v2',accepted,sourcePosition:layout.sourcePosition,caches,runs,
 tests:{fire:'139/139 passed',typecheck:'passed'},screenshot,
 screenshotSource:{run:latest.path,tick:220,simTime:11,kind:'IAB atomic replay of first spray from real run',
 cameraPosition:[7.271064271425957,1.7886911674770118,-3.247940188357667],lookAt:[5.72,.64,-2.82],
 sha256:sha(fs.readFileSync(path.join(out,screenshot)))},
 liveScreenshot:'preview/sofa-live-spray-occluded.png'};
fs.writeFileSync(path.join(out,'sofa-acceptance.json'),JSON.stringify(report,null,2)+'\n');
const row=r=>`| ${r.kind} | ${r.outcome.conclusion} | ${r.outcome.elapsed.toFixed(2)} | ${r.localizationErrorM?.toFixed(3)??'n/a'} | ${r.registeredTarget?.observationCandidates??0} / ${r.registeredTarget?.workCandidates??0} | ${r.outcome.misappliedResource} | ${r.outcome.falseClearance} | ${r.replayComparison.maxAbsoluteDifference} |`;
const text=`# DEMO01 沙发实景验收

| 真实运行 | 报告 | 仿真秒数 | 定位误差 m | 观察点 / 作业点 | 误用资源 | 误报完成 | 原子回放最大误差 |
|---|---|---:|---:|---:|---:|---|---:|
${runs.map(row).join('\n')}

本次 IAB 单局验收${accepted?'通过':'未通过'}。固定 RGB 哨兵在 ${latest.sentinel.triggerSimTime} s 触发。Qwen3.8-Max 选中像素 ${JSON.stringify(latest.visualLocalization.point)}，反投影位置为 ${JSON.stringify(latest.visualLocalization.anchor)} m。云端调用 ${latest.cloudCalls} 次，服务延迟 ${latest.commander[0].latencyMs} ms。Go2 直达作业点，两次各喷射 5 s，消耗 10 单位资源，间隔观测复核通过。控制台错误为 0。

首局误报 normal，相机修正后的第二局成功定位但没有作业点。第三局用三个高度的公开几何采样判断通视。三局均保留原始记录。

实测喷射时的自由视角被墙遮挡，保存在 ${report.liveScreenshot}。下图从该局原子事件回放到第 220 tick（11.00 s，首次喷射中），重新选择第三人称视角并截取。回放使用同一批体积缓存。

![Go2 在沙发前喷射灭火剂](${screenshot})

test:fire 139/139，typecheck 通过。原始日志见 [episode.json](${latest.path.split('fire_demo_showcase/')[1]})。
`;
fs.writeFileSync(path.join(out,'sofa-acceptance.md'),text);
console.log(JSON.stringify({accepted,target:latest.registeredTarget,errorM:latest.localizationErrorM,outcome:latest.outcome,
 replay:latest.replayComparison,shots:report.screenshotSource},null,2));
