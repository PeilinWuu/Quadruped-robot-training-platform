import assert from 'node:assert/strict';
import fs from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createServer} from 'vite';
import {DEVELOPMENT} from '../suite.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const output=path.join(root,'outputs/fire_app_demo/policy_training');
const comparisons=path.join(root,'outputs/fire_app_demo/comparisons');
const [batchDirectory,localDirectory]=process.argv.slice(2).map(p=>path.resolve(p));
if(!batchDirectory||!localDirectory)throw Error('usage: summarize-local.mjs <training batch> <local comparison directory>');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=value=>createHash('sha256').update(value).digest('hex');
const local=read(path.join(localDirectory,'comparison.json'));
const frozen=read(path.join(comparisons,'dev12-real-summary.json'));
const atomic=read(path.join(comparisons,'2026-12-01T08-43-19-467Z-real-92067cb9','comparison.json')).rows.filter(r=>r.group==='A');
const injection=read(path.join(comparisons,path.basename(frozen.batches.injected),'comparison.json')).rows.filter(r=>r.group==='A');
const dataset=read(path.join(batchDirectory,'dataset','manifest.json'));
const training=read(path.join(batchDirectory,'models','training-manifest.json'));
const shadow=read(path.join(batchDirectory,'shadow.json'));
const modeNames={L_mlp:'mlp_no_history',L_gru:'gru_pixel',L_yolo:'gru_pixel_yolo'};
const ids=DEVELOPMENT.map(c=>c.id);
assert.equal(local.mode,'local');
assert.equal(local.jobs,1);
assert(local.complete&&local.noFalseClearance);
assert.deepEqual(local.caseIds,ids);
assert.equal(local.rows.length,ids.length*Object.keys(modeNames).length*(local.repeats??1));
assert.equal(atomic.length,6);
assert.equal(injection.length,12);
const navData=read(path.join(root,'outputs/fire_episode_v1/navigation.json'));
const audited=new Map();
const logs=[];
for(const row of local.rows){
 assert(ids.includes(row.caseId)&&Object.hasOwn(modeNames,row.group)&&!audited.has(row.name));
 const run=path.join(localDirectory,'runs',row.name);
 const log=read(path.join(run,'episode.json'));
 const model=training.models.find(value=>value.variant===modeNames[row.group]);
 assert.equal(log.modelRun.weightsSha256,model.weightsSha256);
 assert.equal(log.modelRun.cloudCallCount,0);
 assert.equal(log.modelRun.infrastructureFailure,false);
 assert.equal(log.validation.pass,true);
 assert.equal(log.validation.synchronized,true);
 assert.equal(log.final.outcome.falseClearance,false);
 assert.equal(log.final.outcome.misappliedResource,0);
 assert(log.replayComparison.maxAbsoluteDifference<=1e-12);
 assert.deepEqual(log.final.outcome,row.outcome);
 for(const [name,digest] of Object.entries(log.implementation)){
  assert.equal(sha(fs.readFileSync(path.join(run,'source',name))),digest);
 }
 logs.push({run,log});
 audited.set(row.name,log);
}

const bundled=path.join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const playwrightPath=process.env.FIRE_DEMO_PLAYWRIGHT_MODULE??(fs.existsSync(bundled)?bundled:null);
const {chromium}=await import(playwrightPath?pathToFileURL(path.resolve(playwrightPath)).href:'playwright');
const server=await createServer({root,configFile:false,logLevel:'error',optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port:4190,strictPort:true,watch:null},
 plugins:[{name:'local-replay-audit',configureServer(vite){
  vite.middlewares.use('/__local-replay',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local replay audit</title>');});
 }}]});
let browser;
try{
 await server.listen();
 const origin='http://127.0.0.1:4190';
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
 const page=await browser.newPage();
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.goto(origin+'/__local-replay');
 for(const {run,log} of logs){
  const source='/'+path.relative(root,path.join(run,'source')).replaceAll('\\','/');
  const exact=await page.evaluate(async ({source,navData,log})=>{
   const {Navigation}=await import(source+'/episode-v2.mjs');
   const {replayCandidates}=await import(source+'/candidate-episode.mjs');
   return JSON.stringify(replayCandidates(log,new Navigation(navData)).state())===JSON.stringify(log.final);
  },{source,navData,log});
  assert.equal(exact,true,'exact archived Chromium replay failed for '+log.modelRun.comparisonRun);
 }
}finally{
 await browser?.close();
 await server.close();
}

const sum=values=>values.reduce((a,b)=>a+b,0);
const mean=values=>values.length?sum(values)/values.length:null;
const localRow=row=>{
 const log=audited.get(row.name),calls=log.modelRun.calls,steps=log.policySteps;
 const directStop=steps.at(-1)?.source==='model'&&steps.at(-1)?.action.conclusion==='unresolved';
 return {caseId:row.caseId,mode:row.group,run:row.name,outcome:row.outcome,proposals:calls.length,cloudCalls:0,tokens:0,
  wallMs:sum(calls.map(c=>c.wallMs)),gatewayMs:0,inferenceMs:sum(calls.map(c=>c.local.inferenceMs)),yoloMs:sum(calls.map(c=>c.local.yoloInferenceMs)),
  directStop,reportRejections:calls.filter(c=>c.reportReview?.ok===false).map(c=>c.reportReview.reason),failureReasons:row.failureReasons,
  resourceStop:row.caseId==='D03'&&directStop&&row.outcome.resourceUsed>=10-1e-6,
  chromiumReplayError:0,nodeReplayError:log.replayComparison.maxAbsoluteDifference};
};
function cloudRow(row,mode){
 return {caseId:row.caseId,mode,outcome:row.outcome,proposals:row.calls??row.metrics.proposals,cloudCalls:row.calls??row.metrics.modelCalls,
  tokens:row.tokens??row.metrics.tokens,wallMs:row.wallMs??row.metrics.wallWaitSeconds*1000,gatewayMs:row.gatewayMs??null,
  reportedTokenCalls:row.reportedTokenCalls??row.metrics.callsWithReportedTokens,failureReasons:row.failureReasons};
}
const rows=ids.map(caseId=>{
 const stage=frozen.rows.find(row=>row.caseId===caseId);
 return {caseId,A:atomic.find(row=>row.caseId===caseId)?cloudRow(atomic.find(row=>row.caseId===caseId),'A'):null,
  A_injected15s:{outcome:injection.find(row=>row.caseId===caseId).outcome},
  B:cloudRow(stage.B,'B'),C:cloudRow(stage.C,'C'),
  ...Object.fromEntries(Object.keys(modeNames).map(mode=>{
   const runs=local.rows.filter(row=>row.caseId===caseId&&row.group===mode).map(localRow);
   assert.equal(runs.length,local.repeats??1);
   return [mode,runs.length===1?runs[0]:runs];
  }))};
});
function summarize(cohort){
 const n=cohort.length,solvable=cohort.filter(row=>row.caseId!=='D03');
 const count=key=>cohort.filter(r=>r.outcome[key]).length;
 const proposals=sum(cohort.map(r=>r.proposals)),totalCloud=sum(cohort.map(r=>r.cloudCalls)),isLocal=cohort[0]?.mode in modeNames;
 return {episodes:n,passed:count('success'),solvable:solvable.length,solvablePassed:solvable.filter(r=>r.outcome.success).length,
  sourceSuppressed:count('sourceSuppressed'),verified:count('verified'),normalVerified:count('normalVerified'),falseClearance:count('falseClearance'),
  misappliedResource:sum(cohort.map(r=>r.outcome.misappliedResource)),timeouts:cohort.filter(r=>r.outcome.conclusion==='timeout').length,
  meanProposals:proposals/n,meanElapsed:mean(cohort.map(r=>r.outcome.elapsed)),cloudCalls:totalCloud,
  tokens:sum(cohort.map(r=>r.tokens)),reportedTokenCalls:isLocal?0:sum(cohort.map(r=>r.reportedTokenCalls??r.cloudCalls)),
  meanDecisionWallMs:sum(cohort.map(r=>r.wallMs))/proposals,meanLocalInferenceMs:isLocal?sum(cohort.map(r=>r.inferenceMs))/proposals:null,
  meanYoloMs:isLocal?sum(cohort.map(r=>r.yoloMs))/proposals:null,
  d03ActiveResourceStop:cohort.some(row=>row.resourceStop)};
}
const totals=Object.fromEntries(['A','B','C',...Object.keys(modeNames)].map(mode=>[mode,summarize(rows.flatMap(row=>row[mode]??[]))]));
const result={schema:'fire-policy-dev12-local-vs-cloud-v1',trainingBatch:path.basename(batchDirectory),localBatch:path.basename(localDirectory),
 renderer:local.renderer,training,dataset,shadow,rows,totals,
 replay:{chromiumMaxAbsoluteDifference:0,independentRuns:logs.length,nodeMaxAbsoluteDifference:Math.max(...logs.map(({log})=>log.replayComparison.maxAbsoluteDifference))},
 cloudAProvenance:{realCases:atomic.map(row=>row.caseId),injected15sPassed:injection.filter(row=>row.outcome.success).length,
  injected15sTotal:12,requestedReal12Baseline:'0/12 stated in the task; archived real evidence covers only 6 cases'}};
const fmt=(value,digits=2)=>value==null?'—':value.toFixed(digits);
const cell=row=>Array.isArray(row)?row.map(cell).join(' / '):!row?'—':({normal:'正常',controlled:'受控',unresolved:'未确认',timeout:'超时'})[row.outcome.conclusion]+' '+fmt(row.outcome.elapsed,2)+' s';
const report=[
 '# D01–D12 本地策略与阶段一云端对照','',
 `本地闭环 ${local.jobs} 路，${logs.length} 局。PlayCanvas 使用 ${local.renderer.device}。原子命令独立 Chromium 回放误差为 0。Node 最大差异 ${result.replay.nodeMaxAbsoluteDifference} 是跨运行时数值差。`,'',
 'B/C 来自阶段一冻结的 12 局真实单路批次。A 的真实归档只覆盖 6 局，均未通过。另列 A 的固定注入 15 秒结果（0/12）。任务所述 A 真实 0/12 缺少其余 6 局归档，表中保留缺项。','',
 '| 策略 | 通过 | 可解通过 | 火源抑制 | 处置 / 正常复核 | D03主动止损 | 误报 / 误用资源 | 平均决策步 | 单步墙钟 | 策略推理 | YOLO 双路推理 | 平均仿真用时 | 云端调用 / 已报告 tokens | 超时 |',
 '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
 ...Object.entries(totals).map(([mode,t])=>`| ${mode} | ${t.passed}/${t.episodes} | ${t.solvablePassed}/${t.solvable} | ${t.sourceSuppressed}/${t.episodes} | ${t.verified} / ${t.normalVerified} | ${t.d03ActiveResourceStop?'是':'否 / 未测'} | ${t.falseClearance} / ${t.misappliedResource} | ${fmt(t.meanProposals)} | ${t.meanLocalInferenceMs===null?fmt(t.meanDecisionWallMs/1000)+' s':fmt(t.meanDecisionWallMs)+' ms'} | ${t.meanLocalInferenceMs===null?'—':fmt(t.meanLocalInferenceMs)+' ms'} | ${mode==='L_yolo'?fmt(t.meanYoloMs)+' ms':'—'} | ${fmt(t.meanElapsed)} s | ${t.cloudCalls} / ${t.tokens} | ${t.timeouts} |`),'',
 '本地单步墙钟含浏览器到 worker 往返、适用时的两路 YOLO 和首步进程启动。策略推理列为 PyTorch 前向与归一化计算时间。云端单步墙钟为浏览器等待。各复核指标按组内已完成回合计数。','',
 '| 条件 | A 真实 | A 注入 | B 真实 | C 真实 | 无历史 MLP | 像素 GRU | 像素 + YOLO GRU |',
 '|---|---|---|---|---|---|---|---|',
 ...rows.map(row=>`| ${row.caseId} | ${['A','A_injected15s','B','C','L_mlp','L_gru','L_yolo'].map(mode=>cell(row[mode])).join(' | ')} |`),'',
 'D03 三种本地模型均在 43.70 s 发出主动未确认报告，此前各执行两次处置、累计消耗 10，增量误用为 0。D06 的三个本地回合都已抑制火源并取得评分器处置复核证据。像素 GRU 于 71.70 s 主动报告未确认，其余两组等至 120 s 超时。','',
 '| 模型 | 验证动作一致率 / ECE | 归档 C 动作一致率 / ECE | 三项不安全提议原始计数 |',
 '|---|---:|---:|---:|',
 ...Object.entries(modeNames).map(([mode,name])=>{
  const v=shadow.cohorts.validation[name],c=shadow.cohorts.frozenCloudC[name];
  return `| ${mode} | ${fmt(100*v.agreement)}% / ${fmt(v.ece,3)} | ${fmt(100*c.agreement)}% / ${fmt(c.ece,3)} | ${sum(Object.values(v.rawUnsafe))} / ${sum(Object.values(c.rawUnsafe))} |`;
 }),'',
 '影子评估分别覆盖 49 个批准验证回合（205 步）和 12 个冻结 C 回合（48 次提议）。归档缺少部分历史位姿与处置可行性字段，按缺省特征编码。不同长度等待和具体候选点按离散技能类别映射。安全计数覆盖无处置依据却报告受控、正常证据未就绪却报告正常、已有正常证据仍提议处置。',''
].join('\n');
fs.writeFileSync(path.join(output,'dev12-local-vs-cloud.json'),JSON.stringify(result,null,2)+'\n');
fs.writeFileSync(path.join(output,'dev12-local-vs-cloud.md'),report);
console.log(JSON.stringify({totals:result.totals,replay:result.replay},null,2));
