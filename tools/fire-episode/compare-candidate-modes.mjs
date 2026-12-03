import {readFileSync, mkdirSync, writeFileSync, existsSync, renameSync, readdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {createServer} from 'vite';
import {fireDemoPlugin} from './demo-plugin.mjs';
import {requireCredential} from './probe-perception.mjs';
import {CASES,DEVELOPMENT} from './suite.mjs';
import {checkpointDirectory,LocalPolicyWorker,POLICY_VARIANTS} from './local-policy.mjs';
import {GC_MODES} from './local-policy-protocol.mjs';
import {OOD_CASES,getOodCase} from './ood-suite.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const core=['D01','D02','D04','D09','D10','D11'];
const {values:args}=parseArgs({options:{
 mode:{type:'string',default:'injected'},cases:{type:'string',default:core.join(',')},
 groups:{type:'string',default:'A,B'},delay:{type:'string',default:'15'},
 'max-calls':{type:'string'},split:{type:'string',default:'development'},repeats:{type:'string',default:'1'},jobs:{type:'string'},'previous-batch':{type:'string'},
 'playwright-module':{type:'string'},'resume-dir':{type:'string'},channel:{type:'string',default:'msedge'},port:{type:'string',default:'4173'},
 'model-preset':{type:'string'},
}});
const stage3b=args.mode==='stage3b',stage3c=args.mode==='stage3c';
const hybrid=args.mode==='hybrid',full=args.mode==='full',real=args.mode==='real'||hybrid||full||stage3b||stage3c;
const gc=args.mode==='gc',local=args.mode==='local'||gc,policyMode=local||hybrid||full||stage3b||stage3c,repeats=Number(args.repeats),split=args.split;
const modelPreset=args['model-preset']??(stage3c?'qwen3.7-plus':'gpt-6.1-sol');
const casePool=(stage3b||stage3c)&&split==='development'?[...DEVELOPMENT.filter(row=>core.includes(row.id)),...OOD_CASES.map(getOodCase)]:
 split==='development'?DEVELOPMENT:split==='reserved'?CASES.filter(row=>row.split==='reserved'):[];
const caseIds=args.cases==='all'?casePool.map(c=>c.id):args.cases.split(',');
const groups=args.groups.split(',');
const localGroups=['L_reactive','L_mlp','L_gru','L_yolo'];
const fullGroups=[...localGroups,...(split==='reserved'?['C']:[]),'H_hybrid'];
if(local||stage3b) localGroups.push(...Object.keys(GC_MODES));
const gcGroups=['GC_tv_only','GC_tv_slots','GC_stove_only','GC_all'];
const maxCalls=Number(args['max-calls']??(policyMode?36:8)),delaySeconds=real||local?null:Number(args.delay),jobs=Number(args.jobs??(real||local?1:2)),port=Number(args.port);
const limit=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const stage3bGroups=['L_gru','GC_all','C','MLLM_GC'];
const validMode=['injected','real','local','hybrid','full','gc','stage3b','stage3c'].includes(args.mode);
const allowedGroups=stage3b?stage3bGroups:stage3c?['MLLM_GC']:gc?gcGroups:local?localGroups:hybrid?['H_hybrid']:full?fullGroups:['A','B','C'];
const expectedGroups=full?groups.length===fullGroups.length&&fullGroups.every(group=>groups.includes(group)):true;
if(!validMode||!['development','reserved'].includes(split)||!casePool.length||caseIds.some(id=>!casePool.some(c=>c.id===id))||
 groups.some(group=>!allowedGroups.includes(group))||!expectedGroups||
 new Set(groups).size!==groups.length||new Set(caseIds).size!==caseIds.length||
 split==='reserved'&&(args.mode!=='full'||args.cases!=='all'||jobs!==1||repeats!==1||maxCalls!==36)||
 split==='development'&&args.mode==='full'&&args.cases!=='all'||
 gc&&(args.cases!=='all'||repeats!==1||maxCalls!==36||gcGroups.some(group=>!groups.includes(group)))||
 stage3b&&(args.cases!=='all'||repeats!==1||maxCalls!==36||stage3bGroups.some(group=>!groups.includes(group)))||
 stage3c&&(args.cases!=='all'||repeats!==1||maxCalls!==36||groups.length!==1||groups[0]!=='MLLM_GC'||
  !['qwen3.7-plus','qwen3.8-flash','gpt-6.1-sol'].includes(modelPreset))||
 !limit(maxCalls,1,36)||!limit(jobs,1,6)||!limit(port,1024,65535)||
 !real&&!local&&!limit(delaySeconds,1,60)||!limit(repeats,1,3)||!policyMode&&repeats!==1)
 throw Error('invalid comparison parameters');
if(local&&jobs!==1)throw Error('Local GPU comparison requires --jobs 1 for comparable latency');
if(real&&jobs!==1)throw Error('Real comparison requires --jobs 1 so model calls run serially');
if(real)requireCredential(modelPreset==='gpt-6.1-sol'?'default':'dashscope');
if(local||stage3b||stage3c){
 const worker=new LocalPolicyWorker();
 for(const group of groups.filter(group=>Object.hasOwn(GC_MODES,group))){
  if(!worker.info(GC_MODES[group]).available)throw Error('Stage 3A checkpoint unavailable: '+group);
 }
 if((stage3b||stage3c)&&worker.info(GC_MODES.GC_all).weightsSha256!=='3dd250a6ce42a5e9cc98c5316aceeee980ff01ea7d7943084b6ad0180c60038a')
  throw Error('Stage 3 evaluation requires the Stage 3A frozen GC weights');
}
const git=(...values)=>execFileSync('git',values,{cwd:root,encoding:'utf8'}).trim();
let freezeCommit=null;
if(split==='reserved'){
 freezeCommit=git('rev-parse','HEAD');
 const expectedFreeze='aeb6d0e105c293de0dd50f0e7e6bb3ab09e813c1';
 const dirty=execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).split(/\r?\n/).filter(Boolean);
 if(freezeCommit!==expectedFreeze||git('log','-1','--format=%B').indexOf('Pre-Holdout Freeze')<0||
  dirty.some(row=>!/^ M tools\/fire-episode\/(?:compare-candidate-modes\.mjs|demo-plugin\.mjs)$/.test(row)))
  throw Error('reserved evaluation requires the frozen policy commit; only this comparison receipt hotfix may be dirty');
 if(git('diff','--name-only','HEAD','--','tools/fire-episode/candidate-prompt.txt','tools/fire-episode/candidate-atomic-prompt.txt','tools/fire-episode/candidate-gateway.mjs','tools/fire-episode/candidate-protocol.mjs','tools/fire-episode/candidate-executor.mjs','tools/fire-episode/local-policy-protocol.mjs','tools/fire-episode/local-policy.mjs','tools/fire-episode/local-policy-worker.py','tools/fire-episode/policy-training/features.mjs','tools/fire-episode/policy-training/checkpoints','tools/fire-episode/demo-model.json'))
  throw Error('frozen prompts, policies, features or checkpoints changed');
 const status=new LocalPolicyWorker({directory:checkpointDirectory});
 if(process.env.FIRE_POLICY_DIR||process.env.FIRE_VISION_MODEL||POLICY_VARIANTS.some(variant=>!status.info(variant).available))
  throw Error('reserved evaluation requires the frozen default checkpoints');
}
const casesFor=group=>{
 if(stage3b)return group==='MLLM_GC'?caseIds:group==='L_gru'?['OOD01']:OOD_CASES;
 if(stage3c)return caseIds;
 return !gc||group==='GC_all'?caseIds:caseIds.filter(id=>group==='GC_stove_only'?id<'D10':id>='D10');
};
const runs=groups.flatMap(group=>casesFor(group).flatMap(id=>Array.from({length:repeats},(_,n)=>({group,name:`${id}-${group}${repeats>1?`-r${n+1}`:''}` }))));
const runNames=policyMode?runs.map(run=>run.name):caseIds.flatMap(id=>groups.map(group=>`${id}-${group}`));
const localRuns=policyMode?runs.filter(run=>localGroups.includes(run.group)).map(run=>run.name):[];
const hybridRuns=runNames.filter(name=>name.endsWith('-H_hybrid'));
const policyByRun=Object.fromEntries(runNames.map(name=>[name,name.endsWith('-H_hybrid')?'H_hybrid':localGroups.find(group=>name.includes('-'+group))??name.slice(name.lastIndexOf('-')+1)]));
const maxCallsByRun=Object.fromEntries(runNames.map(name=>[name,hybridRuns.includes(name)||name.endsWith('-MLLM_GC')?2:
 (full||stage3b)&&name.endsWith('-C')?8:maxCalls]));
const providerCallBudget=runNames.filter(name=>!localRuns.includes(name)).reduce((n,name)=>n+maxCallsByRun[name],0);
const directory=args['resume-dir']?resolve(args['resume-dir']):join(root,
 stage3c?'outputs/fire_app_demo/stage3c_qwen_sentinel':stage3b?'outputs/fire_app_demo/stage3b_ood':gc?'outputs/fire_app_demo/policy_training/gc_stage3a/comparisons':'outputs/fire_app_demo/comparisons',
 new Date().toISOString().replace(/[:.]/g,'-')+'-'+args.mode+'-'+randomUUID().slice(0,8));
mkdirSync(join(directory,'runs'),{recursive:true});
const results=new Map();
const read=path=>JSON.parse(readFileSync(path,'utf8'));
if(args['resume-dir']){
 const prior=read(join(directory,'comparison.json'));
 if(prior.mode!==args.mode||prior.split!==split||prior.jobs!==jobs||prior.maxCallsPerEpisode!==maxCalls||prior.repeats!==repeats||JSON.stringify(prior.caseIds)!==JSON.stringify(caseIds)||
  JSON.stringify(prior.groups)!==JSON.stringify(groups))throw Error('resume directory does not match comparison parameters');
 for(const row of prior.rows??[])if(row.outcome||row.error)results.set(row.name,row);
}
const round=(n,d=2)=>Number(n.toFixed(d));
const mean=values=>values.length?round(values.reduce((sum,v)=>sum+v,0)/values.length):null;
const previousPath=args.mode==='real'?resolve(args['previous-batch']??join(root,'outputs/fire_app_demo/comparisons/2026-12-01T08-43-19-467Z-real-92067cb9')):null;
function callMetrics(trace){
 const attachments=trace.attachments??[trace.input,...(trace.input.recentViews??[])]
  .flatMap(group=>group.packets.filter(p=>p.valid).map(()=>({detail:'high'})));
  return {callId:trace.callId,startedAt:trace.startedAt,latencyMs:trace.latencyMs,ok:trace.ok,model:trace.model,promptSha256:trace.promptSha256,configSha256:trace.configSha256,images:attachments.length,highDetail:attachments.filter(a=>a.detail==='high').length,
  lowDetail:attachments.filter(a=>a.detail==='low').length,seconds:trace.latencyMs/1000,inputTokens:trace.usage?.prompt_tokens??null};
}
function summarizeCalls(calls){
 const latency=calls.map(c=>c.seconds).filter(Number.isFinite).sort((a,b)=>a-b);
 const tokens=calls.map(c=>c.inputTokens).filter(Number.isFinite);
 return {calls:calls.length,meanSeconds:mean(latency),medianSeconds:latency.length?
  mean([latency[Math.floor((latency.length-1)/2)],latency[Math.floor(latency.length/2)]]):null,
  maxSeconds:latency.at(-1)??null,meanInputTokens:mean(tokens),inputTokensReported:tokens.length};
}
let previous=null,renderer=null;
if(previousPath&&existsSync(join(previousPath,'comparison.json'))){
 const prior=read(join(previousPath,'comparison.json'));
 const rows=prior.rows.filter(row=>row.outcome&&caseIds.includes(row.caseId)).map(row=>({
  ...row,callMetrics:row.traces.map(file=>callMetrics(read(join(previousPath,file)))),
 }));
 previous={path:previousPath,jobs:prior.jobs,rows};
}
function record(name){
 const log=read(join(directory,'runs',name,'episode.json'));
 const outcome=log.final.outcome,calls=log.modelRun.calls;
 const commanderCalls=log.modelRun.commanderCalls??[];
 const allCalls=[...commanderCalls,...calls];
 if(log.modelRun.experimentGroup==='MLLM_GC'&&
  (commanderCalls.length>2||calls.some(call=>call.callId||call.local?.upgraded)||
   log.modelRun.cloudCallCount!==commanderCalls.filter(call=>call.callId).length))
  throw Error('commander call or handoff audit failed');
 if(localGroups.includes(log.modelRun.experimentGroup)&&(log.modelRun.infrastructureFailure||log.modelRun.cloudCallCount||calls.some(c=>!c.local||c.callId||c.local.upgraded)))
  throw Error(log.modelRun.infrastructureFailure?calls.find(c=>c.error)?.error??'local inference failed':'unexpected non-local decision');
 const reasons=allCalls.flatMap(c=>[c.discardReason,c.error?'model-call-error':null].filter(Boolean));
 reasons.push(...log.policySteps.filter(s=>s.result?.ok===false&&!s.result.reason.startsWith('report-')).map(s=>s.result.reason));
 if(log.modelRun.stopReason)reasons.push(log.modelRun.stopReason);
 if(outcome.conclusion==='unresolved'&&!reasons.length)reasons.push('unresolved');
 const measured=[];
 const traces=allCalls.filter(c=>c.callId).map(c=>{
  const file=join('calls',name,c.callId+'.json');
  const trace=read(join(directory,file));
  if(trace.callId!==c.callId||JSON.stringify(trace.action??null)!==JSON.stringify(c.action??null)||trace.latencyMs!==c.latencyMs||
   trace.requestSha256!==c.requestSha256)throw Error('comparison call audit mismatch');
  measured.push(callMetrics(trace));
  return file;
 });
 if(!real&&traces.length)throw Error('unexpected provider trace in delay injection');
 const stage3=Object.hasOwn(GC_MODES,log.modelRun.experimentGroup);
 return {caseId:log.suite.caseId,group:policyByRun[name]??log.modelRun.experimentGroup,model:log.modelRun.model,outcome,
  ...(stage3b||stage3c?{commanderCalls,commanderDirective:log.modelRun.commanderDirective,commanderReportReviews:log.modelRun.commanderReportReviews,
   goalTarget:log.modelRun.goalTarget,infrastructureFailure:log.modelRun.infrastructureFailure,
   triggerReason:log.modelRun.triggerReason??null,triggerSimTime:log.modelRun.triggerSimTime??null,
   triggerSavedSeconds:log.modelRun.sentinelTrigger?.savedSeconds??0,sentinel:log.modelRun.sentinel??null}:{}),
  ...(stage3?{goalTarget:log.modelRun.goalTarget,localPredictionCount:log.modelRun.localPredictionCount}:{}),
  callMetrics:measured,
  modelDecisions:calls.map(c=>({captureTick:c.captureTick,responseTick:c.responseTick,action:c.action,latencyMs:c.latencyMs,
   discardReason:c.discardReason,error:c.error,...(stage3?{local:c.local}:{} )})),
  executionReceipts:log.policySteps.map(s=>({executionTick:s.executionTick,action:s.action,result:s.result?.reason})),
  metrics:{modelCalls:traces.length,proposals:calls.length,tokens:allCalls.filter(c=>Number.isFinite(c.usage?.total_tokens)).reduce((n,c)=>n+c.usage.total_tokens,0),
   callsWithReportedTokens:allCalls.filter(c=>Number.isFinite(c.usage?.total_tokens)).length,
   wallWaitSeconds:round(((stage3b||stage3c)?allCalls.filter(c=>c.callId):calls).reduce((n,c)=>n+(c.wallMs??0),0)/1000),
   injectedSeconds:real||local?0:calls.length*delaySeconds,
   localInferenceMs:calls.reduce((n,c)=>n+(c.local?.inferenceMs??0),0),yoloInferenceMs:calls.reduce((n,c)=>n+(c.local?.yoloInferenceMs??0),0),
   prefetches:calls.filter(c=>c.requestDuringLocalTask).length},
  replay:log.replayComparison,browserReplayExact:log.validation.pass,reportReviews:calls.filter(c=>c.reportReview).map(c=>({captureTick:c.captureTick,responseTick:c.responseTick,...c.reportReview})),
  weightsSha256:log.modelRun.weightsSha256??null,promptSha256:log.modelRun.promptSha256??null,configSha256:log.modelRun.configSha256??null,traces,failureReasons:reasons};
}
function summarize(){
 const rows=runNames.map(name=>({name,...results.get(name)}));
 const totals=groups.map(group=>{
  const completed=rows.filter(r=>r.group===group&&r.outcome),n=completed.length;
  const count=key=>completed.filter(r=>r.outcome[key]).length;
  const sum=key=>completed.reduce((total,r)=>total+r.metrics[key],0);
  const avg=key=>n?round(sum(key)/n):null;
  const reasons={};
  for(const r of completed)for(const reason of r.failureReasons)reasons[reason]=(reasons[reason]??0)+1;
  const rate=key=>n?count(key)/n:null;
  return {group,completed:n,planned:casesFor(group).length,successRate:rate('success'),truthControlledRate:rate('truthControlled'),
   verifiedRate:rate('verified'),normalVerifiedRate:rate('normalVerified'),falseClearance:count('falseClearance'),
   misappliedResource:round(completed.reduce((t,r)=>t+r.outcome.misappliedResource,0),4),
   meanModelCalls:avg('modelCalls'),meanProposals:avg('proposals'),totalTokens:sum('tokens'),callsWithReportedTokens:sum('callsWithReportedTokens'),
   meanWallWaitPerCallSeconds:sum('modelCalls')?round(sum('wallWaitSeconds')/sum('modelCalls')):null,
   totalWallWaitSeconds:round(sum('wallWaitSeconds')),totalInjectedSeconds:sum('injectedSeconds'),prefetches:sum('prefetches'),
   timeouts:completed.filter(r=>r.outcome.conclusion==='timeout').length,failureReasons:reasons};
 });
 const noFalseClearance=totals.every(group=>group.falseClearance===0);
 const complete=rows.every(r=>r.outcome);
 const cohorts=real?[...(previous?['A','B'].map(group=>({label:`上轮 ${group}`,rows:previous.rows.filter(r=>r.group===group)})):[]),
  ...groups.map(group=>({label:`本轮 ${group}`,rows:rows.filter(r=>r.group===group&&r.outcome)}))]
  .map(({label,rows:subset})=>{
   const measured=subset.flatMap(r=>r.callMetrics),nine=measured.filter(c=>c.images===9);
   return {label,all:summarizeCalls(measured),nineImages:{...summarizeCalls(nine),
    meanLowDetail:mean(nine.map(c=>c.lowDetail))}};
  }):[];
 const traceFiles=[];
 const walkCalls=directory=>{if(!existsSync(directory))return;for(const entry of readdirSync(directory,{withFileTypes:true})){
  const file=join(directory,entry.name);if(entry.isDirectory())walkCalls(file);else if(entry.isFile()&&entry.name.endsWith('.json'))traceFiles.push(file);
 }};
 walkCalls(join(directory,'calls'));
 const traces=traceFiles.map(file=>({file,trace:read(file)}));
 const linked=new Set(rows.flatMap(row=>row.traces??[]).map(file=>resolve(directory,file)));
 const spans=traces.map(({file,trace})=>({id:trace.callId,file,start:Date.parse(trace.startedAt),ms:trace.latencyMs}));
 const serialCallAudit=jobs===1&&spans.every(call=>Number.isFinite(call.start)&&Number.isFinite(call.ms))&&
  new Set(spans.map(call=>call.id)).size===spans.length&&spans.sort((a,b)=>a.start-b.start).every((call,i)=>!i||spans[i-1].start+spans[i-1].ms<=call.start);
 const unreconciledProviderCalls=traces.filter(({file})=>!linked.has(file)).map(({file,trace})=>({run:file.split(/[\\/]/).at(-2),callId:trace.callId,
  startedAt:trace.startedAt,latencyMs:trace.latencyMs,ok:trace.ok,totalTokens:trace.usage?.total_tokens??null}));
 const report={mode:args.mode,split,freezeCommit,delaySeconds,caseIds,groups,jobs,repeats,renderer,maxCallsPerEpisode:maxCalls,providerCallBudget:real?providerCallBudget:0,
  serialCallAudit,providerTraceCount:traces.length,unreconciledProviderCalls,
  complete,noFalseClearance,totals,rows,
  ...(previous?{previousBatch:{path:previous.path,jobs:previous.jobs,
   atomicBaseline:previous.rows.filter(row=>row.group==='A').map(({callMetrics,...row})=>row)}}:{}),callCohorts:cohorts};
 writeFileSync(join(directory,'comparison.json.partial'),JSON.stringify(report,null,2));
 renameSync(join(directory,'comparison.json.partial'),join(directory,'comparison.json'));
 const percent=n=>n==null?'—':(100*n).toFixed(1)+'%';
 const table=[
  '| 组别 | 完成 | 通过率 | 抑制率 | 处置复核率 | 正常复核率 | 误报完成 | 误用资源 | 平均模型调用 | 平均提议 | 已报告 tokens | 墙钟等待 s | 平均单次墙钟 s | 注入延迟 s | 预取 | 超时 |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...totals.map(t=>`| ${[t.group,`${t.completed}/${t.planned}`,percent(t.successRate),percent(t.truthControlledRate),
   percent(t.verifiedRate),percent(t.normalVerifiedRate),t.falseClearance,t.misappliedResource,t.meanModelCalls??'—',t.meanProposals??'—',
   t.callsWithReportedTokens?`${t.totalTokens}（${t.callsWithReportedTokens} 次有用量）`:'—',t.totalWallWaitSeconds,t.meanWallWaitPerCallSeconds??'—',t.totalInjectedSeconds,t.prefetches,t.timeouts].join(' | ')} |`),
  '', '| 条件与组别 | 结论 | 通过 | 火源抑制 | 复核 / 正常复核 | 误报完成 | 调用 / 提议 | 失败或拦截原因 |',
  '|---|---|---:|---:|---|---:|---|---|',
  ...rows.map(r=>`| ${r.name} | ${r.outcome?.conclusion??'—'} | ${r.outcome?.success??'—'} | ${r.outcome?.truthControlled??'—'} | ${r.outcome?`${r.outcome.verified} / ${r.outcome.normalVerified}`:'—'} | ${r.outcome?.falseClearance??'—'} | ${r.metrics?`${r.metrics.modelCalls} / ${r.metrics.proposals}`:'—'} | ${(r.failureReasons??[r.error??'待运行']).join(', ').replaceAll('|','\\|')} |`),
  '', ...totals.map(t=>`- ${t.group} 组原因计数 ${Object.entries(t.failureReasons).map(([k,v])=>k+' ×'+v).join('，')||'—'}`),
 ];
 const timingTable=cohorts.length?['','| 批次 | 调用 | 平均网关响应 s | 9 图调用 | 9 图平均响应 s | 9 图中位响应 s | 9 图平均 input tokens（返回用量次数） | 9 图中平均低精度图数 |',
  '|---|---:|---:|---:|---:|---:|---:|---:|',
  ...cohorts.map(({label,all,nineImages:n})=>`| ${[label,all.calls,all.meanSeconds??'—',n.calls,n.meanSeconds??'—',n.medianSeconds??'—',
   n.meanInputTokens==null?'—':`${n.meanInputTokens}（${n.inputTokensReported}）`,n.meanLowDetail??'—'].join(' | ')} |`),
  '', '延迟为网关记录的单次响应耗时。九图样本按实际附件数分组。前后批次的并发、提示词、视觉精度和实际轨迹均可能有差异。']:[];
 writeFileSync(join(directory,'comparison.md'),['# 动态候选模式对照','',
  `模式 ${args.mode}，并发 ${jobs}。每局提议上限 ${maxCalls}。安全验收 ${complete&&noFalseClearance?'通过':complete?'失败':'待完成'}。`,
  ...(renderer?[`渲染 ${renderer.mode}（${renderer.device}）。`]:[]),
  ...(previous?[`历史批次使用 jobs=${previous.jobs}，A 组来自该批次，记录于本报告 JSON。`]:[]),'',
  'A 为原子动作和历史预取/报告时效。B 启用本地闭环、公开核验就绪度和报告复核。C 在 B 上增加热像及固定 RGB 变化像素摘要。各比率分母均为该组已完成的回合，逐局结果可区分正常与火情。复核指标来自独立评分器，可与报告结论不同。','',
  '注入模式使用真实渲染图像驱动确定性规则。注入延迟单独统计，模型调用、模型 token 和模型墙钟等待为零或无数据。真实模式的墙钟等待为浏览器请求耗时之和，并发运行时不同回合可重叠。','',
  ...table,...timingTable,''].join('\n'));
 return report;
}
async function playwright(){
 const external=args['playwright-module']??process.env.FIRE_DEMO_PLAYWRIGHT_MODULE;
 if(external)return import(pathToFileURL(resolve(external)).href);
 const bundled=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
 if(existsSync(bundled))return import(pathToFileURL(bundled).href);
 return import('playwright');
}
async function launchRenderer(chromium){
 const common=['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding'];
 for(const software of [false,true]){
  const browser=await chromium.launch({channel:args.channel,headless:true,
   args:software?[...common,'--enable-unsafe-swiftshader']:common});
  try{
   const page=await browser.newPage();
   try{
    const device=await page.evaluate(()=>{
     const canvas=document.createElement('canvas');
     const gl=canvas.getContext('webgl2',{antialias:true,alpha:false,preserveDrawingBuffer:true});
     if(!gl||gl.isContextLost())return null;
     const debug=gl.getExtension('WEBGL_debug_renderer_info');
     return gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);
    });
    if(device)return {browser,renderer:{mode:software?'swiftshader-fallback':'default-webgl',device}};
   }finally{await page.close();}
  }catch(error){
   await browser.close();
   throw error;
  }
  await browser.close();
  console.log('WebGL2 initialization failed in',software?'SwiftShader fallback':'default headless renderer');
 }
 throw Error('WebGL2 unavailable with both default headless rendering and SwiftShader fallback');
}
const server=await createServer({root,configFile:false,logLevel:'error',cacheDir:join(root,'node_modules/.vite-fire-comparison'),
 optimizeDeps:{entries:['tools/fire-episode/demo.html']},
 server:{host:'127.0.0.1',port,strictPort:true},plugins:[fireDemoPlugin({offline:local,comparison:{runs:runNames,directory,maxCalls,real,local,hybrid,full,stage3b,stage3c,sentinel:stage3c,modelPreset,localRuns,hybridRuns,policyByRun,maxCallsByRun,split,port}})]});
const pageUrl=`http://127.0.0.1:${port}/tools/fire-episode/demo.html?comparison=1`;
let browser;
try{
 await server.listen();
 const {chromium}=await playwright();
 ({browser,renderer}=await launchRenderer(chromium));
 summarize();
 console.log(directory);
 console.log(renderer);
 let next=0;
 async function worker(){
  const page=await browser.newPage();
  async function ready(){
   try{
    await page.waitForFunction(()=>window.episodeDiagnostics?.ready&&window.episodeDiagnostics?.serviceAvailable,{},
     {polling:250,timeout:180000});
   }catch(error){
    const state=await page.evaluate(()=>({
     ready:window.episodeDiagnostics?.ready,serviceAvailable:window.episodeDiagnostics?.serviceAvailable,
     status:document.getElementById('status')?.textContent,error:document.getElementById('error')?.textContent,
    }));
    throw Error(`comparison renderer startup: ${JSON.stringify(state)}`,{cause:error});
   }
  }
  page.on('pageerror',error=>console.error('renderer:',error.message));
  page.on('requestfailed',request=>console.error('renderer request:',new URL(request.url()).pathname,request.failure()?.errorText));
  try{
   await page.goto(pageUrl,{waitUntil:'commit',timeout:120000});
   await ready();
   console.log('comparison renderer ready');
   while(next<runNames.length){
    const run=runNames[next++];
    if(results.has(run))continue;
    const item=policyMode?runs.find(value=>value.name===run):null;
    const policy=localGroups.includes(item?.group)||['H_hybrid','MLLM_GC'].includes(item?.group)?item.group:'cloud';
    const caseId=run.slice(0,run.indexOf('-'));
    try{
     await page.evaluate(options=>window.episodeDiagnostics.runComparison(options),{run,caseId,split:(stage3b||stage3c)&&OOD_CASES.includes(caseId)?'ood':split,
      maxCalls:stage3b&&policy==='cloud'?maxCallsByRun[run]:maxCalls,delaySeconds,policyMode:policy,
      sentinel:stage3c,stepLocalTasks:stage3b||stage3c||policy!=='cloud'});
     const row=record(run);results.set(run,row);
     console.log(run,row.outcome.conclusion,'success='+row.outcome.success,'proposals='+row.metrics.proposals,'replayDiff='+row.replay.maxAbsoluteDifference);
    }catch(error){
     results.set(run,{error:error.message});
     console.error(run,error.message);
     await page.reload({waitUntil:'commit'});
     await ready();
    }
    summarize();
   }
  }finally{await page.close();}
 }
 await Promise.all(Array.from({length:Math.min(jobs,runNames.length)},worker));
 const final=summarize();
 // Chromium is the authoritative exact replay. Node independently replays the
 // same commands, but Math.exp can differ in its last bit across V8 builds.
 if(!final.complete||!stage3b&&!final.noFalseClearance||jobs===1&&!final.serialCallAudit||final.rows.some(row=>
  !row.browserReplayExact||row.replay?.maxAbsoluteDifference>1e-12||row.group==='H_hybrid'&&row.metrics?.modelCalls>2))process.exitCode=1;
}finally{
 await browser?.close();
 await server.close();
}
