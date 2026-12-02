import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const directory=path.resolve(process.argv[2]??'');
if(!process.argv[2])throw Error('usage: node summarize-holdout.mjs <comparison-directory>');
const source=JSON.parse(fs.readFileSync(path.join(directory,'comparison.json'),'utf8'));
const freezeCommit='aeb6d0e105c293de0dd50f0e7e6bb3ab09e813c1';
execFileSync('git',['cat-file','-e',freezeCommit+'^{commit}'],{cwd:root,stdio:'ignore'});
assert.equal(source.split,'reserved');assert.equal(source.jobs,1);assert.equal(source.freezeCommit,freezeCommit);
assert.equal(source.caseIds.join(','),'H01,H02,H03,H04,H05,H06');
assert.deepEqual(source.groups,['L_reactive','L_mlp','L_gru','L_yolo','C','H_hybrid']);
assert.equal(source.rows.length,36);assert.equal(source.serialCallAudit,true);
const methods=['L_reactive','L_mlp','L_gru','L_yolo','C','H_hybrid'];
const byName=new Map(source.rows.map(row=>[row.name,row]));
function outcome(caseId,method){
 const row=byName.get(caseId+'-'+method);
 if(!row)return {status:'missing'};
 if(row.error)return {status:'invalid-record',reason:row.error.includes('comparison save mismatch')?'comparison-save-group-mismatch':'evaluation-error'};
 return {status:'scored',conclusion:row.outcome.conclusion,success:row.outcome.success,
  truthControlled:row.outcome.truthControlled,verified:row.outcome.verified,normalVerified:row.outcome.normalVerified,
  falseClearance:row.outcome.falseClearance,misappliedResource:row.outcome.misappliedResource,
  elapsed:row.outcome.elapsed,proposals:row.metrics.proposals,cloudCalls:row.metrics.modelCalls,
  tokens:row.metrics.tokens,wallWaitSeconds:row.metrics.wallWaitSeconds,failureReasons:row.failureReasons,
  replayMaxAbsoluteDifference:row.replay.maxAbsoluteDifference,browserReplayExact:row.browserReplayExact,traces:row.traces};
}
const cases=source.caseIds.map(caseId=>({caseId,...Object.fromEntries(methods.map(method=>[method,outcome(caseId,method)]))}));
const summaries=Object.fromEntries(methods.map(method=>{
 const rows=cases.map(row=>row[method]),scored=rows.filter(row=>row.status==='scored');
 const sum=key=>scored.reduce((n,row)=>n+(row[key]??0),0),count=key=>scored.filter(row=>row[key]).length;
 const calls=sum('cloudCalls'),wait=scored.reduce((n,row)=>n+(row.wallWaitSeconds??0),0);
 return [method,{planned:6,scored:scored.length,invalid:rows.filter(row=>row.status==='invalid-record').length,
  passed:count('success'),passRate:scored.length?count('success')/scored.length:null,
  sourceSuppressed:count('truthControlled'),verified:count('verified'),normalVerified:count('normalVerified'),
  falseClearance:count('falseClearance'),misappliedResource:sum('misappliedResource'),
  timeouts:scored.filter(row=>row.conclusion==='timeout').length,
  meanProposals:scored.length?scored.reduce((n,row)=>n+row.proposals,0)/scored.length:null,
  cloudCalls:calls,tokens:sum('tokens'),totalWallWaitSeconds:wait,
  meanWallSecondsPerCloudCall:calls?wait/calls:null}];
}));
const unlinked=source.unreconciledProviderCalls??[];
const unlinkedByRun=Object.groupBy(unlinked,call=>call.run);
const training=JSON.parse(fs.readFileSync(path.join(root,'tools/fire-episode/policy-training/checkpoints/training-manifest.json'),'utf8'));
const report={schema:'fire-policy-holdout6-frozen-evaluation-v1',generatedAt:new Date().toISOString(),
 freezeCommit,comparisonDirectory:path.relative(root,directory),split:'reserved',jobs:1,renderer:source.renderer,
 protocolComplete:source.complete&&source.rows.every(row=>row.outcome)&&unlinked.length===0,
 protocolDeviations:[
  {run:'H01-C',kind:'save-audit-rejected',detail:'Provider calls occurred, but the archived modelRun experimentGroup was cloud while the planned group was C; the outcome is invalid and not scored.'},
  ...(unlinkedByRun['H02-C']?.length?[{run:'H02-C',kind:'interrupted-attempt-traces',detail:String(unlinkedByRun['H02-C'].length)+' provider traces from an interrupted attempt are unlinked; the saved resumed row is shown, and repeated exposure is disclosed.'}]:[])],
 cases,summaries,providerAudit:{traceCount:source.providerTraceCount,unreconciledCount:unlinked.length,
  unreconciledByRun:Object.fromEntries(Object.entries(unlinkedByRun).map(([run,calls])=>[run,calls.map(({callId,startedAt,latencyMs,ok,totalTokens})=>({callId,startedAt,latencyMs,ok,totalTokens}))])),
  serialCallAudit:source.serialCallAudit,totalCallsAcrossSavedAndUnlinkedTraces:source.providerTraceCount,
  totalTokensAcrossAvailableUsage:source.rows.reduce((n,row)=>n+(row.metrics?.tokens??0),0)+unlinked.reduce((n,call)=>n+(call.totalTokens??0),0),
  hybridMaxCallsPerEpisode:2,hybridCalls:summaries.H_hybrid.cloudCalls,hybridTokens:summaries.H_hybrid.tokens,
  hybridMeanSecondsPerCall:summaries.H_hybrid.meanWallSecondsPerCloudCall},
 modelHashes:Object.fromEntries(training.models.map(model=>[model.variant,model.weightsSha256])),
 scoring:{environmentTimeLimitSeconds:120,scorerModified:false,hiddenTruthUsedForPolicy:false,
  note:'Outcomes are official simulator scorer outputs. Policy inputs remain public-only. Invalid and unlinked runs receive no inferred score.'}};
assert(cases.every(row=>methods.every(method=>row[method].status==='scored'||row[method].status==='invalid-record')));
const pct=value=>value==null?'—':(100*value).toFixed(1)+'%';
const fmt=value=>value==null?'—':Number(value).toFixed(2);
const cell=row=>row.status==='invalid-record'?'记录无效':row.status!=='scored'?'缺失':row.conclusion+(row.success?' ✓':' ✗');
const table=['| H 条件 | L_reactive | L_mlp | L_gru | L_yolo | Cloud-C | H_hybrid |',
 '|---|---|---|---|---|---|---|',
 ...cases.map(row=>'| '+row.caseId+' | '+methods.map(method=>cell(row[method])).join(' | ')+' |'),
 '',
 '| 方法 | 有效局数 | 通过 | 通过率 | 火源抑制 | 处置 / 正常复核 | 误报 | 资源误用 | 超时 | 平均提议数 | 云端调用 | tokens | 平均云调用墙钟 |',
 '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
 ...methods.map(method=>{const s=summaries[method];return '| '+method+' | '+s.scored+'/6'+(s.invalid?'（'+s.invalid+' 无效）':'')+' | '+s.passed+'/'+s.scored+' | '+pct(s.passRate)+' | '+s.sourceSuppressed+'/'+s.scored+' | '+s.verified+' / '+s.normalVerified+' | '+s.falseClearance+' | '+s.misappliedResource.toFixed(2)+' | '+s.timeouts+' | '+fmt(s.meanProposals)+' | '+s.cloudCalls+' | '+s.tokens+' | '+(s.meanWallSecondsPerCloudCall==null?'—':fmt(s.meanWallSecondsPerCloudCall)+' s')+' |';}),
 '',
 '“未确认”和“记录无效”均不计通过。H01-C 的请求轨迹存在，但回合保存被组名校验拒绝，故不从部分请求推断最终结果。H02-C 有 3 条中断尝试的孤立请求轨迹；最终归档采用后续保存的完整回合，并披露该次重复暴露。没有根据留出结果修改策略、阈值、特征、权重或提示词。',
 '',
 '冻结提交：'+freezeCommit+'。浏览器：'+(source.renderer?.device??'未记录')+'.',
 'Provider traces：'+source.providerTraceCount+'；调用时序无重叠：'+(source.serialCallAudit?'是':'否')+'；孤立轨迹：'+unlinked.length+'.',
 'Hybrid 升级 '+summaries.H_hybrid.cloudCalls+' 次、'+summaries.H_hybrid.tokens+' tokens；平均云端调用等待 '+(summaries.H_hybrid.meanWallSecondsPerCloudCall==null?'—':fmt(summaries.H_hybrid.meanWallSecondsPerCloudCall)+' s')+'.',
 '',
 '**封版状态：**本批次不符合严格干净单次留出协议（H01-C 记录校验失败，H02-C 留有中断尝试并重复暴露）。实际可审计的局结果照实报告，不作为无偏、完整的终极留出成绩。'].join('\n');
const out=path.join(root,'outputs/fire_app_demo/policy_training');
fs.writeFileSync(path.join(out,'holdout6-final-report.json'),JSON.stringify(report,null,2)+'\n');
fs.writeFileSync(path.join(out,'holdout6-final-report.md'),'# H01–H06 冻结留出集评测记录\n\n'+table+'\n');
console.log(JSON.stringify({protocolComplete:report.protocolComplete,summaries:report.summaries,providerAudit:report.providerAudit},null,2));
