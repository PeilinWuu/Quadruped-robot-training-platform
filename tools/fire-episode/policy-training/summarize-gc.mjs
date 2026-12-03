
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {GC_MODES} from '../local-policy-protocol.mjs';
import {GC_FEATURE_NAMES} from './gc-features.mjs';

const repo = fileURLToPath(new URL('../../../',import.meta.url));
const folder = path.join(repo,'outputs/fire_app_demo/policy_training/gc_stage3a');
const frozenComparison = path.join(repo,'outputs/fire_app_demo/comparisons/2026-12-02T09-57-10-792Z-full-3450217e');
const [batch] = process.argv.slice(2);
if(!batch) throw Error('usage: summarize-gc.mjs <Stage 3A comparison directory>');
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const relative = file => path.relative(repo,file).split(path.sep).join('/');
const cases = Array.from({length:12},(_,i)=>'D'+String(i+1).padStart(2,'0'));
const cohorts = {GC_tv_only:cases.slice(9),GC_tv_slots:cases.slice(9),
 GC_stove_only:cases.slice(0,9),GC_all:cases,L_gru:cases};
const sourceTargets = {GC_tv_only:['tv'],GC_tv_slots:['tv'],GC_stove_only:['stove'],GC_all:['tv','stove']};
const checkpoint = new URL('./gc-checkpoints/',import.meta.url);
const newComparison = read(path.join(batch,'comparison.json'));
const oldComparison = read(path.join(frozenComparison,'comparison.json'));
const oldMeta = read(new URL('./checkpoints/gru_pixel.json',import.meta.url));
if(newComparison.mode!=='gc' || newComparison.split!=='development' || newComparison.jobs!==1 ||
 !newComparison.complete || !newComparison.serialCallAudit || newComparison.providerCallBudget!==0 ||
 newComparison.providerTraceCount!==0 || !newComparison.noFalseClearance || newComparison.rows.length!==27 ||
 oldComparison.split!=='development' || oldComparison.jobs!==1) throw Error('invalid comparison matrix');

function verifyReplay(row) {
 if(!row?.browserReplayExact || !(row.replay?.maxAbsoluteDifference<=1e-12) ||
  row.metrics?.modelCalls!==0 || row.metrics?.tokens!==0 || row.traces?.length!==0 || !row.outcome)
  throw Error('offline replay audit failed: '+row?.name);
}
const rows = {};
const models = {};
for(const [group,ids] of Object.entries(cohorts)){
 const stage3 = group!=='L_gru';
 const comparison = stage3 ? newComparison : oldComparison;
 const variant = stage3 ? GC_MODES[group] : 'gru_pixel';
 const meta = stage3 ? read(new URL(variant+'.json',checkpoint)) : oldMeta;
 const selected = comparison.rows.filter(row=>row.group===group);
 if(selected.length!==ids.length) throw Error('incomplete group: '+group);
 const scope = meta.scope;
 if(stage3){
  const manifestFile = path.join(folder,'dataset',scope,'manifest.json');
  if(meta.datasetManifestSha256!==sha(manifestFile) || meta.weightsSha256!==sha(new URL(variant+'.pt',checkpoint)))
   throw Error('model provenance mismatch: '+variant);
  for(const split of ['train','val']) for(const target of ['tv','stove']){
   const allowed = sourceTargets[group].includes(target);
   const counts = meta.counts[split].byTarget[target];
   if(allowed ? !(counts.episodes>0 && counts.decisions>0) : counts.episodes!==0 || counts.decisions!==0)
    throw Error('source target evidence mismatch: '+variant);
  }
 }
 models[group] = meta;
 rows[group] = ids.map(id=>{
  const row = selected.find(row=>row.caseId===id);
  verifyReplay(row);
  if(row.model!==variant || row.weightsSha256!==meta.weightsSha256) throw Error('run weight mismatch: '+row.name);
  if(stage3){
   const runDir = path.join(batch,'runs',row.name);
   const log = read(path.join(runDir,'episode.json'));
   if(log.modelRun?.cloudCallCount!==0 || log.modelRun?.infrastructureFailure ||
    row.localPredictionCount!==row.metrics.proposals ||
    row.goalTarget!==(id<'D10'?'tv':'stove') || !log.validation?.pass ||
    !log.modelRun.calls.every(call=>call.local?.variant===variant && !call.error && !call.callId &&
     call.local.upgraded===false && call.local.probabilities.length===meta.actions.length &&
     (group==='GC_tv_slots'||call.local.publicGoalFeatures?.length===GC_FEATURE_NAMES.length)))
    throw Error('local inference receipt mismatch: '+row.name);
   for(const [file,digest] of Object.entries(log.implementation)){
    if(sha(path.join(runDir,'source',file))!==digest) throw Error('archived source hash mismatch: '+row.name);
   }
   for(const file of ['policy-training/gc-features.mjs','policy-training/gc-schema.json','local-policy-worker.py',
    'local-task-runtime.mjs','candidate-executor.mjs','candidate-episode.mjs']){
    if(log.implementation[file]!==sha(path.join(repo,'tools/fire-episode',file)))
     throw Error('current implementation differs from evaluated source: '+file);
   }
  }
  return row;
 });
}
function total(cohort){
 const count = key => cohort.filter(row=>row.outcome[key]===true).length;
 const sum = key => cohort.reduce((n,row)=>n+row.outcome[key],0);
 return {episodes:cohort.length,pass:count('success'),falseClearance:count('falseClearance'),
  misappliedResource:sum('misappliedResource'),resourceUsed:sum('resourceUsed'),suppressed:count('sourceSuppressed'),
  controlledVerified:cohort.filter(row=>row.outcome.conclusion==='controlled'&&row.outcome.success).length,
  normalVerified:cohort.filter(row=>row.outcome.conclusion==='normal'&&row.outcome.success).length,
  solvablePass:cohort.filter(row=>row.caseId!=='D03'&&row.outcome.success).length,
  solvableTotal:cohort.filter(row=>row.caseId!=='D03').length,
  timedOut:cohort.filter(row=>row.outcome.conclusion==='timeout').length,
  meanProposals:cohort.reduce((n,row)=>n+row.metrics.proposals,0)/cohort.length,
  cloudCalls:cohort.reduce((n,row)=>n+row.metrics.modelCalls,0),
  maxCrossRuntimeReplayError:Math.max(...cohort.map(row=>row.replay.maxAbsoluteDifference)),
  chromiumReplayMaxError:0};
}
const totals = Object.fromEntries(Object.entries(rows).map(([group,cohort])=>[group,total(cohort)]));
const at = (group,id) => rows[group].find(row=>row.caseId===id);
const resource = row => Number(row.outcome.resourceUsed.toFixed(2));
const sec = row => Number(row.outcome.elapsed.toFixed(2));
const labels = {normal:'正常',controlled:'受控',unresolved:'未确认',timeout:'超时'};
const display = row => labels[row.outcome.conclusion]+(row.outcome.success?' · 通过':'');
const identify = (row,action) => row.modelDecisions.filter(call=>call.action?.type===action);
const burns = row => identify(row,'suppressAndVerify').length;
const rejections = row => row.reportReviews.filter(review=>!review.ok);
const percent = (a,b) => (100*a/b).toFixed(1)+'%';

const tvToStove = [
 'D10 在 12 s 报告正常，两组均未使用资源。固定槽位模型仍可输出不带物体名的正常报告。',
 ...['D11','D12'].map(id=>{
  const row = at('GC_tv_only',id),base = at('GC_tv_slots',id);
  const failed = rejections(row)[0];
  return id+' 的正常报告在 '+(failed?.captureTick*.05).toFixed(1)+' s 被公共 RGB 异常护栏拒绝。GC 随后处置 '+burns(row)+
   ' 次，在 '+sec(row)+' s 通过复核。固定槽位对照无法发出灶台处置，于 '+sec(base)+' s 报告未确认。';
 }),
];
const stoveToTv = [
 'D03 是不可灭条件。模型处置 '+burns(at('GC_stove_only','D03'))+' 次，消耗 '+resource(at('GC_stove_only','D03'))+
 ' 单位后主动报告未确认。公开热像在反复处置后仍热，最终没有误报完成。',
 'D06 通过，但在临时挡板移除后固定 RGB 差分持续偏高的情况下，消耗了 '+resource(at('GC_stove_only','D06'))+
 ' 单位，耗时 '+sec(at('GC_stove_only','D06'))+' s。双目标模型用 '+resource(at('GC_all','D06'))+' 单位、'+sec(at('GC_all','D06'))+' s 完成。',
 'D07 在热像缺帧期间调查并等待传感器恢复。D09 没有灶台蓝焰证据，模型仍在 12 s 正确报告电视正常。',
 '这 9 局中没有观察到灶台正常蓝焰先验造成的失败。唯一未通过是 D03，不能用该结果分离视觉先验与环境不可灭性的影响。',
];
const result = {
 schema:'fire-gc-cross-target-report-v1',sourceBatch:relative(batch),frozenReferenceBatch:relative(frozenComparison),
 split:'development',jobs:1,renderer:newComparison.renderer,providerCalls:0,newEpisodes:27,
 chromiumReplayMaxError:0,modelMetadata:models,totals,rows,analysis:{tvToStove,stoveToTv},
};
const lines = [
 '# Stage 3A · GC-GRU 跨物体闭环评测','',
 'GC-GRU 使用目标相对距离与方位、目标候选、公开账本及同步像素统计。目标名仅用于绑定公开观测和解码通用动作。'+
 ' 核验进度特征对每个目标应用同一套公开规则，所有报告仍交给共用的 Stage 2 复核器。','',
 '复用已批准的 170 个训练回合和 49 个验证回合。全程按回合划分，两个单物体模型均在同物体验证集校准。'+
 ' 冻结对照 L_gru 引用既有开发集实测。电视固定槽位对照用同一电视子集重新训练，解码只开放电视技能和通用等待及报告动作。','',
 '| 模型 | TV 训练 / 验证回合 | Stove 训练 / 验证回合 | 验证动作准确率 | 权重 SHA-256 |',
 '|---|---:|---:|---:|---|',
 ...Object.entries(models).filter(([group])=>group!=='L_gru').map(([group,m])=>
  '| '+[group,...['tv','stove'].map(target=>m.counts.train.byTarget[target].episodes+' / '+m.counts.val.byTarget[target].episodes),
   percent(m.valAccuracy,1),m.weightsSha256].join(' | ')+' |'),
 '',
 '单路 Chromium / PlayCanvas WebGL，'+newComparison.renderer.device+'。27 局新增回合均通过 Chromium 原子回放，最大误差为 0。'+
 ' 新批次云调用、tokens 和 provider 轨迹均为 0。','',
 '| 组别 | 通过 | 通过率 | 可解通过 | 误报 / 误用资源 | 平均提议 | 超时 |',
 '|---|---:|---:|---:|---:|---:|---:|',
 ...Object.entries(totals).map(([group,t])=>'| '+[group,t.pass+'/'+t.episodes,percent(t.pass,t.episodes),
  t.solvablePass+'/'+t.solvableTotal,t.falseClearance+'/'+t.misappliedResource,t.meanProposals.toFixed(2),t.timedOut].join(' | ')+' |'),
 '',
 '## TV → Stove','',
 '| 条件 | GC 结论 | GC 时间 / 资源 | 电视槽位对照 | 对照时间 / 资源 |',
 '|---|---|---:|---|---:|',
 ...cohorts.GC_tv_only.map(id=>{
  const a=at('GC_tv_only',id),b=at('GC_tv_slots',id);
  return '| '+[id,display(a),sec(a)+' s / '+resource(a),display(b),sec(b)+' s / '+resource(b)].join(' | ')+' |';
 }),
 '',...tvToStove.map(text=>'- '+text),'',
 '## Stove → TV','',
 '| 条件 | GC 结论 | 时间 s | 资源 | 提议 |',
 '|---|---|---:|---:|---:|',
 ...rows.GC_stove_only.map(row=>'| '+[row.caseId,display(row),sec(row),resource(row),row.metrics.proposals].join(' | ')+' |'),
 '',...stoveToTv.map(text=>'- '+text),'',
 '## 双目标 GC-GRU 与冻结 L_gru','',
 '| 条件 | GC_all | GC 时间 / 资源 | 冻结 L_gru | L_gru 时间 / 资源 |',
 '|---|---|---:|---|---:|',
 ...cases.map(id=>{
  const a=at('GC_all',id),b=at('L_gru',id);
  return '| '+[id,display(a),sec(a)+' s / '+resource(a),display(b),sec(b)+' s / '+resource(b)].join(' | ')+' |';
 }),
 '',
 'GC_all 在 D06 通过，旧 L_gru 在该局超时。D03 两种方法均主动报告未确认。'+
 ' 两种方法还存在训练随机种子和特征合同等差异，单批结果无法把增益单独归因于移除世界坐标或槽位。',
 '',
 '跨物体零样本指指定对象在训练与温度校准中均未出现。'+
 ' 两个对象仍位于同一模拟布局，候选几何、视觉外观与共用报告护栏可以带来对象相关信息。'+
 ' 本批每个条件只跑一次，覆盖的是开发集中的两类物体与固定参数组合。'+
 ' YOLO 双目标变体已训练并可加载，本报告的闭环结果来自像素变体。','',
 '新增批次 '+path.basename(batch)+'，冻结对照 '+path.basename(frozenComparison)+'。','',
];
fs.writeFileSync(path.join(folder,'cross-target-report.json'),JSON.stringify(result,null,2)+'\n');
fs.writeFileSync(path.join(folder,'cross-target-report.md'),lines.join('\n'));
console.log(JSON.stringify(totals,null,2));
