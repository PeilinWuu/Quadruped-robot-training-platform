
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {CASES} from './suite.mjs';
import {getOodCase,OOD_CASES} from './ood-suite.mjs';
import {configFingerprint} from './policy-training/sampler.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const out=path.join(root,'outputs/fire_app_demo');
const stage=path.join(out,'stage3b_ood');
const [arg]=process.argv.slice(2);
if(!arg)throw Error('usage: summarize-stage3b.mjs <comparison directory>');
const batch=path.resolve(arg);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const rel=file=>path.relative(root,file).split(path.sep).join('/');
const quote=text=>String.fromCharCode(96)+text+String.fromCharCode(96);
const core=['D01','D02','D04','D09','D10','D11'];
const methods=['C','L_gru','GC_all','MLLM_GC'];
const names={C:'Cloud-C',L_gru:'L_gru',GC_all:'GC_all',MLLM_GC:'MLLM_GC'};
const labels={normal:'正常',controlled:'受控',timeout:'超时',unresolved:'未确认'};
const weights='3dd250a6ce42a5e9cc98c5316aceeee980ff01ea7d7943084b6ad0180c60038a';
const cloudBatch=path.join(out,'comparisons','2026-12-01T11-40-10-721Z-real-0883b996');
const localBatch=path.join(out,'comparisons','2026-12-02T09-57-10-792Z-full-3450217e');
const gc=read(path.join(out,'policy_training/gc_stage3a/cross-target-report.json'));
const cloud=read(path.join(cloudBatch,'comparison.json'));
const local=read(path.join(localBatch,'comparison.json'));
const current=read(path.join(batch,'comparison.json'));
const plan=read(path.join(out,'policy_training/step2a-v2/episode-plan.json'));
for(const id of OOD_CASES){
 const test=getOodCase(id);
 if([...plan.episodes,...CASES].some(row=>row.seed===test.seed||
  configFingerprint(row.config)===configFingerprint(test.config)))
  throw Error('OOD episode overlaps an existing training or benchmark episode');
}
if(current.mode!=='stage3b'||current.jobs!==1||!current.complete||!current.serialCallAudit||
 current.unreconciledProviderCalls.length||current.rows.length!==13||
 cloud.jobs!==1||local.jobs!==1||gc.jobs!==1)
 throw Error('Stage 3B comparison is incomplete or not serial');

const spans=[];
const actual=new Map();
for(const row of current.rows){
 const directory=path.join(batch,'runs',row.name);
 const log=read(path.join(directory,'episode.json'));
 const run=log.modelRun;
 if(!row.browserReplayExact||!log.validation.pass||row.replay.maxAbsoluteDifference!==0||
  run.infrastructureFailure||log.validation.runtimeErrors.length||run.cloudCallCount!==row.metrics.modelCalls)
  throw Error('runtime or replay audit failed: '+row.name);
 if(['GC_all','MLLM_GC'].includes(row.group)&&row.weightsSha256!==weights)
  throw Error('different GC-GRU weights: '+row.name);
 for(const [file,digest] of Object.entries(log.implementation)){
  if(sha(path.join(directory,'source',file))!==digest)throw Error('source archive mismatch: '+row.name);
 }
 for(const file of ['commander-gateway.mjs','commander-prompt.txt','ood-suite.mjs','policy-training/gc-features.mjs']){
  if(log.implementation[file]!==sha(path.join(root,'tools/fire-episode',file)))
   throw Error('current source differs from evaluated code: '+file);
 }
 const tracks=row.traces.map(file=>{
  const trace=read(path.join(batch,file)),start=Date.parse(trace.startedAt);
  if(trace.model!=='gpt-6.1-sol'||!trace.ok||!Number.isFinite(start)||!Number.isFinite(trace.latencyMs))
   throw Error('provider trace audit failed: '+row.name);
  spans.push({id:trace.callId,start,end:start+trace.latencyMs});
  return {file:rel(path.join(batch,file)),trace};
 });
 const commander=run.commanderCalls??[];
 if(row.group==='MLLM_GC'){
  if(!commander.length||commander.length>2||tracks.length!==commander.length||
   run.calls.some(call=>!call.local||call.callId||call.local.upgraded)||
   tracks.some(({trace})=>trace.input.protocol!=='fire-semantic-commander-v1'||
    trace.attachments.length!==3||trace.attachments.some(a=>a.group!=='current'||a.detail!=='high')||
    new Set(trace.attachments.map(a=>a.tick)).size!==1))
   throw Error('semantic handoff audit failed: '+row.name);
  const suppression=log.commands.filter(step=>step.action.type==='suppress');
  if(run.commanderDirective==='normal_clearance'&&suppression.length||
   run.commanderDirective==='delegate_suppress'&&suppression.some(step=>step.action.target!==run.goalTarget))
   throw Error('execution outside directive scope: '+row.name);
 }
 actual.set(row.name,{...row,origin:'stage3b-live',replayChromiumError:0,
  episodeLog:rel(path.join(directory,'episode.json')),
  rawCalls:tracks.map(({file,trace})=>({file,callId:trace.callId,model:trace.model,
   responseModel:trace.responseModel,latencyMs:trace.latencyMs,tokens:trace.usage?.total_tokens??null,
   action:trace.action,promptSha256:trace.promptSha256,configSha256:trace.configSha256})),
  commanderCalls:commander.map(({outputText,action,captureTick,responseTick,latencyMs,wallMs,usage,callId})=>
   ({outputText,action,captureTick,responseTick,latencyMs,wallMs,tokens:usage?.total_tokens??null,callId})),
  atomicActions:log.commands,
  executionReceipts:log.policySteps.map(({tick,executionTick,action,source,result,reportReview})=>
   ({tick,executionTick,action,source,result,reportReview})),
 });
}
spans.sort((a,b)=>a.start-b.start);
if(spans.length!==current.providerTraceCount||new Set(spans.map(span=>span.id)).size!==spans.length||
 spans.some((span,i)=>i>0&&spans[i-1].end>span.start))throw Error('overlapping or missing traces');

function archived(id,method){
 const source=method==='C'?cloud.rows:method==='L_gru'?local.rows:gc.rows.GC_all;
 const row=source.find(row=>row.caseId===id&&row.group===method);
 if(!row?.outcome||row.replay.maxAbsoluteDifference>1e-12||
  method==='GC_all'&&row.weightsSha256!==weights)throw Error('invalid archived result');
 return {...row,origin:'frozen-reference',
  batch:method==='C'?rel(cloudBatch):method==='L_gru'?rel(localBatch):gc.sourceBatch};
}
const grid=[...OOD_CASES,...core].map(id=>({id,methods:Object.fromEntries(methods.map(method=>{
 const live=actual.get(id+'-'+method);
 if(live)return [method,live];
 if(id==='OOD02'&&method==='L_gru')return [method,{origin:'unsupported',reason:'fixed action slots exclude table'}];
 if(!core.includes(id)||method==='MLLM_GC')throw Error('missing live comparison: '+id+'-'+method);
 return [method,archived(id,method)];
}))}));
const coupled=grid.map(row=>row.methods.MLLM_GC);
const digits=n=>Number(n.toFixed(3));
const sum=(rows,key)=>rows.reduce((n,row)=>n+row.metrics[key],0);
const calls=sum(coupled,'modelCalls');
const wall=sum(coupled,'wallWaitSeconds');
const provider=coupled.flatMap(row=>row.rawCalls).reduce((n,call)=>n+call.latencyMs/1000,0);
const predictions=sum(coupled,'proposals');
const totals={
 passed:coupled.filter(row=>row.outcome.success).length,conditions:coupled.length,calls,
 totalTokens:sum(coupled,'tokens'),totalWallWaitSeconds:digits(wall),
 meanCallsPerEpisode:digits(calls/coupled.length),meanClientWallSecondsPerCall:digits(wall/calls),
 meanProviderSecondsPerCall:digits(provider/calls),predictions,
 meanLocalInferenceMs:digits(sum(coupled,'localInferenceMs')/predictions),
 falseClearance:coupled.filter(row=>row.outcome.falseClearance).length,
 misappliedResource:coupled.reduce((n,row)=>n+row.outcome.misappliedResource,0),
};
const result={schema:'fire-stage3b-report-v1',jobs:1,liveBatch:rel(batch),renderer:current.renderer,
 frozenWeightsSha256:weights,providerTraceCount:spans.length,serialCallAudit:true,
 chromiumReplayMaxError:0,liveEpisodes:actual.size,referenceEpisodes:18,
 independence:{disjointSeeds:true,disjointConfigs:true,sharedApartment:true,sharedCachedPyro:true},
 totals,grid};

const cell=row=>row.outcome?(row.outcome.success?'通过':'失败')+' · '+labels[row.outcome.conclusion]:'不支持';
const sec=value=>value.toFixed(2);
const lines=['# Stage 3B · 语义指挥官与目标条件化执行器','',
 '新批次包含 '+actual.size+' 局真实 PlayCanvas WebGL 运行，'+spans.length+' 次 gpt-6.1-sol 请求全程单路且无重叠。各局 Chromium 原子回放误差均为 0。','',
 'OOD01 的正常热源是在电视位置增加的暖色显示面板，继续使用 tv 动作槽位。OOD02 新增 table，初始监控仍指向电视。两个 OOD 的种子和配置均未出现在训练和冻结基准，共享模拟公寓及缓存 Pyro。','',
 '| 工况 | Cloud-C | L_gru | GC_all | MLLM_GC |','|---|---|---|---|---|',
 ...grid.map(({id,methods:rows})=>'| '+[id,...methods.map(method=>cell(rows[method]))].join(' | ')+' |'),'',
 '核心六关的前三列来自既有归档，保持各批次的采样与网络时序。核心六关 MLLM_GC 及全部新增 OOD 方法均先执行同样的 12 秒公开采样。新运行的云端等待计入仿真时钟，墙钟另计。','',
 '| 新运行 | 通过 | 云调用 | tokens | 请求墙钟 s | 仿真 s | 误报完成 | 误用资源 |',
 '|---|---|---:|---:|---:|---:|---:|---:|',
 ...[...actual.values()].map(row=>'| '+[row.caseId+' '+names[row.group],cell(row),row.metrics.modelCalls,
  row.metrics.tokens,sec(row.metrics.wallWaitSeconds),sec(row.outcome.elapsed),
  Number(row.outcome.falseClearance),sec(row.outcome.misappliedResource)].join(' | ')+' |'),'',
 '耦合组通过 '+totals.passed+'/'+totals.conditions+'，平均 '+totals.meanCallsPerEpisode+
 ' 次云端调用/局，共 '+totals.totalTokens+' tokens。浏览器累计等待 '+sec(wall)+' 秒，平均 '+sec(wall/calls)+
 ' 秒/调用。网关平均 '+sec(provider/calls)+' 秒/调用。GC-GRU 的 '+predictions+
 ' 次本地预测平均 '+totals.meanLocalInferenceMs+' ms/次，仅计 Worker 前向计算。','',
 'OOD01 中纯 GC_all 对正常热源误用资源，Cloud-C、L_gru 和耦合组均正确报告正常。OOD02 中纯 GC_all 沿初始目标错误处置。Cloud-C 找到并抑制 table，但受控报告在时间上限后无法执行。耦合组选择 table，完成一次本地调查交接，再由冻结 GC-GRU 处置两次、等待冷却并完成核验。','',
 '这批结果展示了语义选目标和本地闭环在这两个条件中的互补作用。每个 OOD 条件只运行一次，Cloud-C 的 OOD02 结果受网络延迟影响。纯 GC_all 获得公开初始目标，未给它注入正确火源。','',
 '## 新运行的逐步记录',''];
for(const row of actual.values()){
 lines.push('### '+row.caseId+' '+names[row.group],'');
 for(const call of row.commanderCalls)lines.push('- '+sec(call.captureTick*.05)+' s 指挥官原始返回 '+
  quote(call.outputText)+'，网关 '+sec(call.latencyMs/1000)+' s，'+call.tokens+' tokens。');
 for(const step of row.executionReceipts)lines.push('- '+sec((step.executionTick??step.tick)*.05)+' s · '+
  quote(JSON.stringify(step.action))+' · '+step.source+' · '+step.result?.reason+
  (step.reportReview?.observationTicks?' · 核验 tick '+step.reportReview.observationTicks.join(', '):''));
 for(const call of row.rawCalls)lines.push('- 原始请求记录 '+quote(call.file));
 lines.push('- 原子命令及同步图像索引 '+quote(row.episodeLog),'');
}
fs.writeFileSync(path.join(stage,'stage3b-report.json'),JSON.stringify(result,null,2)+'\n');
fs.writeFileSync(path.join(stage,'stage3b-report.md'),lines.join('\n')+'\n');
console.log(JSON.stringify(totals,null,2));
