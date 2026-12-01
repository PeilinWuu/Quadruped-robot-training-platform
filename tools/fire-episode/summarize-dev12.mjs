import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve, relative} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {homedir} from 'node:os';
import {createServer} from 'vite';
import {Navigation} from './episode-v2.mjs';
import {replayCandidates} from './candidate-episode.mjs';
import {compareReplayState} from './thermal-lab-server.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const output=join(root,'outputs/fire_app_demo/comparisons');
const firstBatch='2026-12-01T11-40-10-721Z-real-0883b996';
const injectedBatch='2026-12-01T11-36-49-431Z-injected-8ae277ad';
const firstCases=['D01','D02','D04','D09','D10','D11'];
const remainingCases=['D03','D05','D06','D07','D08','D12'];
const cases=[...firstCases,...remainingCases].sort();
const realGroups=['B','C'];
const frozenSources=['candidate-prompt.txt','candidate-atomic-prompt.txt','candidate-gateway.mjs',
 'candidate-protocol.mjs','candidate-executor.mjs','demo-model.json'];
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const round=value=>Number(value.toFixed(2));

const [nextBatch,...extra]=process.argv.slice(2);
assert(nextBatch&&!extra.length,'Usage: node tools/fire-episode/summarize-dev12.mjs <second real batch directory or name>');
const secondDirectory=resolve(output,nextBatch);
assert.equal(dirname(secondDirectory),resolve(output),'Second batch must be a child of the comparison directory');
const navData=read(join(root,'outputs/fire_episode_v1/navigation.json'));
const nav=new Navigation(navData);

function loadBatch(directory,expectedCases,groups,mode){
 const report=read(join(directory,'comparison.json'));
 assert.equal(report.mode,mode);
 assert.equal(report.complete,true,'Incomplete batch');
 assert.equal(report.noFalseClearance,true,'Batch failed the false-clearance gate');
 assert.deepEqual([...report.caseIds].sort(),expectedCases);
 assert.deepEqual(report.groups,groups);
 const expected=expectedCases.flatMap(id=>groups.map(group=>`${id}-${group}`));
 assert.deepEqual(report.rows.map(row=>row.name).sort(),expected);
 return {directory,report};
}

function injectedRows(batch){
 const rows=new Map();
 for(const row of batch.report.rows){
  assert.equal(row.metrics.modelCalls,0);
  assert.equal(row.traces.length,0);
  assert.equal(row.outcome.falseClearance,false);
  rows.set(row.name,{outcome:row.outcome,proposals:row.metrics.proposals,failureReasons:row.failureReasons});
 }
 return rows;
}

const first=loadBatch(join(output,firstBatch),firstCases,realGroups,'real');
const second=loadBatch(secondDirectory,remainingCases,realGroups,'real');
const injected=loadBatch(join(output,injectedBatch),cases,['A','B','C'],'injected');
assert.equal(injected.report.delaySeconds,15);
assert.equal(first.report.jobs,1);
assert.equal(second.report.jobs,1);
assert.equal(first.report.maxCallsPerEpisode,second.report.maxCallsPerEpisode);
assert.deepEqual(first.report.renderer,second.report.renderer);
const frozen=Object.fromEntries(frozenSources.map(name=>[name,sha(join(root,'tools/fire-episode',name))]));
const expectedImplementation=read(join(first.directory,'runs','D01-B','episode.json')).implementation;
const signatures=new Map(),spans=[],callIds=new Set(),real=new Map(),replayInputs=[];
let sourceHashes=0,maxNodeReplayError=0;

for(const batch of [first,second]){
 for(const row of batch.report.rows){
  const {name,caseId,group}=row;
  assert.equal(name,`${caseId}-${group}`);
  const dir=join(batch.directory,'runs',name);
  const run=read(join(dir,'episode.json'));
  assert.equal(run.schema,'fire-episode-candidates-v1');
  assert.equal(run.suite.caseId,caseId);
  assert.equal(run.suite.split,'development');
  assert.equal(run.config.duration,120);
  const {model,promptSha256,configSha256,calls,maxCallsPerEpisode}=run.modelRun;
  assert.equal(model,'gpt-6.1-sol');
  assert.equal(row.model,model);
  assert.equal(run.modelRun.experimentGroup,group);
  assert.equal(run.modelRun.comparisonRun,name);
  assert.equal(run.modelRun.injectedDelaySeconds,null);
  assert.equal(maxCallsPerEpisode,batch.report.maxCallsPerEpisode);
  assert(calls.length>0&&calls.length<=maxCallsPerEpisode,`${name}: invalid call count`);
  assert.equal(promptSha256,row.promptSha256);
  assert.equal(configSha256,row.configSha256);
  for(const digest of [promptSha256,configSha256])assert.match(digest,/^[0-9a-f]{64}$/);
  const signature={model,promptSha256,configSha256};
  if(!signatures.has(group))signatures.set(group,signature);
  assert.deepEqual(signature,signatures.get(group),`${name}: frozen model signature mismatch`);
  assert.equal(run.validation.pass,true,`${name}: browser replay failed`);
  const nodeReplay=compareReplayState(replayCandidates(run,nav).state(),run.final);
  assert.deepEqual(nodeReplay,run.replayComparison,`${name}: archived Node replay mismatch`);
  assert.deepEqual(nodeReplay,row.replay);
  maxNodeReplayError=Math.max(maxNodeReplayError,nodeReplay.maxAbsoluteDifference);
  replayInputs.push({name,run,source:dir});
  assert.deepEqual(run.final.outcome,row.outcome);
  assert.equal(row.outcome.falseClearance,false);
  const injectedRun=read(join(injected.directory,'runs',name,'episode.json'));
  assert.deepEqual(run.config,injectedRun.config,`${name}: simulator condition differs from injected batch`);
  assert.equal(run.seed,injectedRun.seed);
  assert.equal(run.navigationSourceSha256,injectedRun.navigationSourceSha256);
  assert.deepEqual(run.assets,injectedRun.assets);
  assert.deepEqual(run.candidateGeometry,injectedRun.candidateGeometry);
  assert.deepEqual(Object.keys(run.implementation).sort(),Object.keys(expectedImplementation).sort());
  for(const [file,digest] of Object.entries(run.implementation)){
   assert.equal(sha(join(dir,'source',file)),digest,`${name}: archived source ${file}`);
   if(!['demo.html','demo-viewer.mjs'].includes(file))
    assert.equal(digest,expectedImplementation[file],`${name}: runtime source drift ${file}`);
   sourceHashes++;
  }
  for(const [file,digest] of Object.entries(frozen))assert.equal(run.implementation[file],digest,`${name}: frozen source ${file}`);

  const traceDir=join(batch.directory,'calls',name);
  const traceNames=[];
  let tokens=0,reportedTokenCalls=0,wallMs=0,gatewayMs=0;
  for(const call of calls){
   assert.match(call.callId,/^[a-f0-9-]{36}$/i,`${name}: missing provider call ID`);
   assert(!callIds.has(call.callId),`${name}: duplicate call ID`);
   callIds.add(call.callId);
   const filename=call.callId+'.json';
   traceNames.push(filename);
   const trace=read(join(traceDir,filename));
   assert.equal(trace.callId,call.callId);
   assert.deepEqual({model:trace.model,promptSha256:trace.promptSha256,configSha256:trace.configSha256},signature);
   if(trace.responseModel!=null)assert.equal(trace.responseModel,model);
   assert.equal(trace.input.experimentGroup,group);
   assert.equal(trace.requestSha256,call.requestSha256);
   assert.deepEqual(trace.action??null,call.action??null);
   assert.deepEqual(trace.usage??null,call.usage??null);
   assert.equal(trace.latencyMs,call.latencyMs);
   const started=Date.parse(trace.startedAt);
   assert(Number.isFinite(started)&&Number.isFinite(trace.latencyMs)&&trace.latencyMs>=0);
   assert(Number.isFinite(call.wallMs)&&call.wallMs>=0);
   spans.push({id:call.callId,run:name,started,ended:started+trace.latencyMs});
   wallMs+=call.wallMs;
   gatewayMs+=trace.latencyMs;
   if(Number.isFinite(trace.usage?.total_tokens)){tokens+=trace.usage.total_tokens;reportedTokenCalls++;}
  }
  assert.deepEqual(readdirSync(traceDir).sort(),traceNames.sort(),`${name}: unexpected trace files`);
  assert.deepEqual(row.traces.map(file=>file.replaceAll('\\','/')).sort(),traceNames.map(file=>`calls/${name}/${file}`).sort());
  assert.equal(row.metrics.modelCalls,calls.length);
  assert.equal(row.metrics.tokens,tokens);
  assert.equal(row.metrics.callsWithReportedTokens,reportedTokenCalls);
  real.set(name,{batch:batch.directory,caseId,group,outcome:row.outcome,calls:calls.length,tokens,reportedTokenCalls,
   wallMs,gatewayMs,nodeReplay,modelDecisions:row.modelDecisions,executionReceipts:row.executionReceipts,
   failureReasons:row.failureReasons,reportReviews:row.reportReviews});
 }
}

assert.equal(signatures.get('B').configSha256,signatures.get('C').configSha256,'Different B/C gateway budgets');
spans.sort((a,b)=>a.started-b.started);
for(let i=1;i<spans.length;i++)assert(spans[i].started>=spans[i-1].ended,`Provider calls overlap: ${spans[i-1].run} and ${spans[i].run}`);
assert.equal(real.size,24);

// Re-run the exact archived engine in Chromium as well as Node. V8 versions can
// round a derived Math.exp value differently between runtimes.
async function assertExactBrowserReplays(){
 const bundled=join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
 const override=process.env.FIRE_DEMO_PLAYWRIGHT_MODULE;
 let playwright;
 if(override)playwright=await import(pathToFileURL(resolve(override)).href);
 else playwright=await import(pathToFileURL(bundled).href).catch(error=>{
  if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;
  return import('playwright');
 });
 const server=await createServer({root,configFile:false,logLevel:'error',
  optimizeDeps:{noDiscovery:true},server:{host:'127.0.0.1',port:4175,watch:null},
  plugins:[{name:'replay-audit-page',configureServer(vite){
   vite.middlewares.use('/__replay-audit',(_req,res)=>{
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><title>Candidate replay audit</title>');
   });
  }}]});
 let browser;
 try{
  await server.listen();
  const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  browser=await playwright.chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
  const page=await browser.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin+'/__replay-audit');
  for(const {name,run,source} of replayInputs){
   const modulePath='/'+relative(root,join(source,'source')).replaceAll('\\','/');
   const exact=await page.evaluate(async ({modulePath,navData,run})=>{
    const {Navigation}=await import(modulePath+'/episode-v2.mjs');
    const {replayCandidates}=await import(modulePath+'/candidate-episode.mjs');
    return JSON.stringify(replayCandidates(run,new Navigation(navData)).state())===JSON.stringify(run.final);
   },{modulePath,navData,run});
   assert.equal(exact,true,`${name}: strict Chromium replay mismatch`);
  }
 }finally{
  await browser?.close();
  await server.close();
 }
}
await assertExactBrowserReplays();

function summarize(rows){
 const count=key=>rows.filter(r=>r.outcome[key]).length;
 const sum=key=>rows.reduce((n,row)=>n+row[key],0);
 const calls=sum('calls'),total=rows.length;
 const failures={};
 for(const row of rows.filter(r=>!r.outcome.success)){
  for(const reason of new Set(row.failureReasons.length?row.failureReasons:[row.outcome.conclusion]))
   failures[reason]=(failures[reason]??0)+1;
 }
 const controlled=count('truthControlled'),verified=count('verified'),normalVerified=count('normalVerified');
 return {total,passed:count('success'),solvableTotal:total-1,
  solvablePassed:rows.filter(r=>r.caseId!=='D03'&&r.outcome.success).length,
  controlled,controlledRate:controlled/total,verified,verifiedRate:verified/total,
  normalVerified,normalVerifiedRate:normalVerified/total,falseClearance:count('falseClearance'),
  misappliedResource:round(rows.reduce((n,r)=>n+r.outcome.misappliedResource,0)),
  calls,meanCalls:round(calls/total),meanWallSeconds:round(sum('wallMs')/1000/calls),
  meanGatewaySeconds:round(sum('gatewayMs')/1000/calls),tokens:sum('tokens'),reportedTokenCalls:sum('reportedTokenCalls'),
  timeouts:rows.filter(r=>r.outcome.conclusion==='timeout').length,failedRunsByReason:failures};
}

const offline=injectedRows(injected);
const rows=cases.map(id=>({caseId:id,...Object.fromEntries(realGroups.map(group=>[group,real.get(`${id}-${group}`)])),
 injected15s:Object.fromEntries(['A','B','C'].map(group=>[group,offline.get(`${id}-${group}`)]))}));
const totals=Object.fromEntries(realGroups.map(group=>[group,summarize(rows.map(row=>row[group]))]));
const audit={jobs:1,realEpisodes:real.size,providerCalls:spans.length,overlappingCalls:0,maxReplayError:0,maxNodeReplayError,sourceHashes};
const report={batches:{first:first.directory,second:second.directory,injected:injected.directory},
 signatures:Object.fromEntries(signatures),frozenSourceSha256:frozen,renderer:first.report.renderer,
 maxCallsPerEpisode:first.report.maxCallsPerEpisode,audit,totals,injectedTotals:injected.report.totals,rows};

const result=r=>`${r.outcome.conclusion}${r.outcome.success?' ✓':''}`;
const flags=r=>[r.outcome.truthControlled,r.outcome.verified,r.outcome.normalVerified].map(v=>v?'✓':'–').join(' / ');
const failure=r=>r.failureReasons.length?[...new Set(r.failureReasons)].join(', '):'—';
const runCell=r=>`${result(r)} · ${r.calls} 次 · ${round(r.wallMs/1000/r.calls)} s/次 · ${r.tokens.toLocaleString('en-US')} tokens`;
const lines=['# D01–D12 动态候选真实对照','',
 `B/C 使用同一冻结配置在两个时间批次完成。两个组分别沿用各自的提示词哈希。两批均单路串行，每局最多 ${report.maxCallsPerEpisode} 次请求，仿真上限 120 秒。`,
 '另列固定 15 秒注入结果供对照。注入批次的 A 组使用原子动作，B/C 使用同一个公开观测规则。','',
 '| 组别 | 通过 | 可解条件通过 | 抑制率 | 处置复核率 | 正常复核率 | 误报 | 误用资源 | 平均调用 | 单次墙钟 s | 单次网关 s | 总 tokens（有用量调用） | 超时 |',
 '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
 ...realGroups.map(group=>{
  const t=totals[group],pct=n=>`${n}/${t.total}（${round(100*n/t.total)}%）`;
  return `| ${[group,`${t.passed}/${t.total}`,`${t.solvablePassed}/${t.solvableTotal}`,pct(t.controlled),pct(t.verified),pct(t.normalVerified),
   t.falseClearance,t.misappliedResource,t.meanCalls,t.meanWallSeconds,t.meanGatewaySeconds,
   `${t.tokens.toLocaleString('en-US')}（${t.reportedTokenCalls}/${t.calls}）`,t.timeouts].join(' | ')} |`;
 }),
 '', '可解条件的分母排除 D03。两类复核证据来自评分器，同一局可同时满足。墙钟等待取浏览器请求耗时，网关耗时取原始 trace。',
 '', `固定注入批次通过数 ${report.injectedTotals.map(group=>`${group.group} ${Math.round(group.successRate*group.completed)}/${group.completed}`).join('，')}。`,'',
 '| 条件 | 真实 B | 真实 C | B 抑制 / 处置 / 正常复核 | C 抑制 / 处置 / 正常复核 | 固定 15 秒 A / B / C |',
 '|---|---|---|---|---|---|',
 ...rows.map(({caseId,B,C,injected15s})=>`| ${[caseId,runCell(B),runCell(C),flags(B),flags(C),
  ['A','B','C'].map(g=>result(injected15s[g])).join(' / ')].join(' | ')} |`),
 '', '| 失败局 | 结论 | 原因 |','|---|---|---|',
 ...rows.flatMap(row=>realGroups.filter(g=>!row[g].outcome.success)
  .map(g=>`| ${row.caseId}-${g} | ${row[g].outcome.conclusion} | ${failure(row[g])} |`)),
 '', ...realGroups.map(g=>`- ${g} 组失败局按原因计数（同局可计入多类） ${Object.entries(totals[g].failedRunsByReason).map(([reason,n])=>`${reason} ×${n}`).join('，')||'—'}`),
 '', ...realGroups.map(g=>`- ${g} 组 prompt SHA-256 \`${signatures.get(g).promptSha256}\``),
 `- 共同 config SHA-256 \`${signatures.get('B').configSha256}\``,
 `- ${audit.realEpisodes} 局用各自归档源码在 Chromium 中独立重放，最大误差 0；Node 跨运行时最大误差 ${audit.maxNodeReplayError}。`,
 `- ${audit.providerCalls} 条调用无重叠，${audit.sourceHashes} 项归档源码哈希匹配。`,
 '', '原始批次目录', '', ...Object.values(report.batches).map(directory=>`- \`${directory}\``),''];
writeFileSync(join(output,'dev12-real-summary.json'),JSON.stringify(report,null,2)+'\n');
writeFileSync(join(output,'dev12-real-summary.md'),lines.join('\n'));
console.log(JSON.stringify({audit,totals},null,2));
