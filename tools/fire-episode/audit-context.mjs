// Read-only migration audit of the frozen development runs. Writes only the V3 audit directory.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Navigation,Episode,replay} from './episode-v2.mjs';
import {hash,sanitizeInput,requestBody,parseAction} from './model-gateway.mjs';
import {TaskLedger} from './task-ledger.mjs';
import {ObservationMemory} from './observation-memory.mjs';
import {buildContext,buildContextRequest} from './protocol-v3.mjs';
import {SENSOR_IDS} from './protocol.mjs';

const root = fileURLToPath(new URL('../../',import.meta.url));
const data = path.join(root,'outputs/fire_episode_v2');
const output = path.join(root,'outputs/fire_episode_v3/context-audit');
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const hashFile = file => hash(fs.readFileSync(file));
const relative = file => path.relative(root,file).split(path.sep).join('/');
const nav = new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
assert.equal(hashFile(path.join(root,nav.data.source)),nav.data.sourceSha256);
const config = read(path.join(root,'tools/fire-episode/model-config.json'));
const prompt = fs.readFileSync(path.join(root,'tools/fire-episode/model-prompt.txt'),'utf8');
const sourceFolders = ['tools/fire-episode',
  'outputs/fire_episode_v2/source_snapshots/pre-observer-2026-11-12',
  'outputs/fire_episode_v3/source_snapshots/pre-context-2026-11-16'];
const snapshotChecks = new Map();
function sourceEvidence(implementation) {
  return Object.fromEntries(Object.entries(implementation).map(([name,sha256])=>{
    assert.match(name,/^[a-zA-Z0-9_.-]+$/);
    const source = sourceFolders.map(folder=>path.join(root,folder,name)).find(file=>{
      if (!snapshotChecks.has(file)) snapshotChecks.set(file,fs.existsSync(file)?hashFile(file):null);
      return snapshotChecks.get(file) === sha256;
    });
    assert.ok(source,`missing source snapshot for ${name}`);
    return [name,{sha256,path:relative(source)}];
  }));
}
const evaluations = ['evaluation.json','model-evaluation.json'].map(name=>({
  name,sha256:hashFile(path.join(data,name)),value:read(path.join(data,name)),
}));
const contexts=[], reviews=[], assets={}, runs=[], sourceAssets=new Set();
let checkedImages=0, checkedCalls=0;
function decisionStates(log) {
  const episode=new Episode(nav,log.config,log.seed,log.runId),states=[];
  for(const event of log.events) {
    if(!['command','decision-delay','observe'].includes(event.type)) continue;
    while(episode.tick<event.tick&&!episode.done)episode.step();
    assert.equal(episode.tick,event.tick);
    if(event.type==='observe')episode.recordObservation(event.observationIndices.map(i=>log.observations[i]));
    if(event.type==='decision-delay')episode.elapse(event.seconds);
    if(event.type==='command') {
      const onset=episode.kitchen?episode.config.onset:3.2;
      states.push({abnormalActive:episode.abnormal&&episode.time>=onset&&episode.extinguishedAt===null,
        onsetBoundary:episode.abnormal&&episode.time===onset,
        sourceSuppressed:episode.extinguishedAt!==null,relativeHeat:episode.kitchen?episode.fields().stoveHeat:episode.fields().heat});
      episode.command(event.action);
    }
  }
  return states;
}
for (const evaluation of evaluations) for (const selected of evaluation.value.selectedRuns) {
  const kind = evaluation.name === 'model-evaluation.json' ? 'vlm' : 'rule';
  const folder = path.join(data,kind === 'vlm'?'model_runs':'runs',selected.run);
  const logPath=path.join(folder,'episode.json'), log=read(logPath);
  assert.equal(log.suite.split,'development');assert.equal(log.suite.caseId,selected.caseId);
  assert.equal(log.manifestSha256,hashFile(path.join(root,'tools/fire-episode/suite-manifest.json')));
  const sources=sourceEvidence(log.implementation);
  const replayed=JSON.parse(JSON.stringify(replay(log,nav).state()));
  for(const k of Object.keys(replayed.fields)) assert.ok(Math.abs(replayed.fields[k]-log.final.fields[k]) < 1e-12);
  assert.deepEqual({...replayed,fields:null},{...log.final,fields:null});
  assert.equal(log.policySteps.length,log.commands.length);
  sourceAssets.add(`${log.assets.apartmentSha256}/${log.assets.volumeReferenceSha256}`);
  const imagePayloads=new Map();
  for(const p of log.observations) {
    assert.equal(p.episodeId,log.runId);assert.equal(p.simTime,p.tick*.05);
    if(!p.valid){assert.equal(p.image,null);continue;}
    assert.match(p.image.file,/^sensor-\d+\.png$/);
    const file=path.join(folder,p.image.file),bytes=fs.readFileSync(file);
    assert.equal(hash(bytes),p.image.sha256);assert.equal(bytes.length,p.image.bytes);
    assert.equal(bytes.readUInt32BE(16),960);assert.equal(bytes.readUInt32BE(20),540);
    imagePayloads.set(p.image.sha256,'data:image/png;base64,'+bytes.toString('base64'));
    assets[p.image.sha256] ??= {path:relative(file),bytes:bytes.length};checkedImages++;
  }
  const memory=new ObservationMemory(log.runId),ledger=new TaskLedger();
  const commands=log.events.filter(e=>e.type==='command');
  const states=decisionStates(log);
  const startRow=contexts.length;
  for(let index=0;index<log.policySteps.length;index++) {
    const step=log.policySteps[index],command=commands[index];
    assert.deepEqual({tick:step.tick,action:step.action},log.commands[index]);
    const packets=step.observationIndices.map(i=>log.observations[i]);
    assert.deepEqual(packets.map(p=>p.sensorId),SENSOR_IDS);
    const observed=log.events.find(e=>e.type==='observe'&&JSON.stringify(e.observationIndices)===JSON.stringify(step.observationIndices));
    assert.ok(observed && observed.sequence < command.sequence);
    const full=packets.map(p=>({...p,image:p.valid?imagePayloads.get(p.image.sha256):null}));
    if(kind==='vlm' && step.modelCallId) {
      const trace=read(path.join(data,'model_calls',step.modelCallId+'.json'));
      const input=sanitizeInput({proprioception:step.proprioception,packets:full,history:step.history});
      assert.equal(hash(JSON.stringify(requestBody(input,config,prompt))),trace.requestSha256);
      if(trace.ok) assert.deepEqual(parseAction(JSON.parse(trace.responseText)),step.action);
      assert.equal(trace.promptSha256,hash(prompt));checkedCalls++;
    }
    const current=memory.register({episodeId:log.runId,packets:full,
      proprioception:{...step.proprioception,tick:packets[0].tick,simTime:packets[0].simTime}});
    const options={episodeId:log.runId,memory,ledger,currentGroupId:current.groupId,
      proprioception:step.proprioception,mapVersion:log.navigationSourceSha256};
    const input=buildContext(options),ledgerOnly=buildContext({...options,maxHistoricalGroups:0});
    const built=buildContextRequest({...options,config,prompt});
    assert.equal(built.attachments.length,input.observations.imageCount);
    const rowId=`row-${String(contexts.length).padStart(4,'0')}`;
    contexts.push({rowId,input});

    // Public receipts are reconstructed from execution events. Hidden source events are excluded.
    const until=commands[index+1]?.sequence ?? Infinity;
    const receipt=log.events.find(e=>e.sequence>command.sequence&&e.sequence<until&&e.type==='action-result');
    const terminal=['report','stop'].includes(step.action.type);
    assert.ok(receipt || terminal,'unfinished action needs an explicit interruption adapter');
    const result=receipt ? Object.fromEntries(['ok','reason','action','used'].filter(k=>k in receipt).map(k=>[k,receipt[k]])) : step.result;
    assert.deepEqual(result,step.result);
    const endedTick=receipt?.tick ?? command.tick;
    const execution=ledger.append({index,startedTick:step.tick,endedTick,action:step.action,result,
      from:step.proprioception.robot,to:log.policySteps[index+1]?.proprioception.robot ?? log.final.robot,
      mapVersion:log.navigationSourceSha256});
    // This separate file is for reviewers only. It is never accepted by buildContext().
    const lastSource=log.events.filter(e=>e.sequence<command.sequence&&['source-suppressed','source-reignited'].includes(e.type)).at(-1);
    const afterSuppressed=step.action.type==='suppress'&&lastSource?.type==='source-suppressed';
    reviews.push({rowId,kind,caseId:selected.caseId,label:selected.label,run:selected.run,index,
      execution,requestPreviewSha256:built.requestSha256,reviewStatus:'unreviewed',
      contextCost:{currentImages:ledgerOnly.observations.imageCount,totalImages:input.observations.imageCount,
        currentBytes:ledgerOnly.observations.current.packets.reduce((s,p)=>s+p.bytes,0),
        totalBytes:[input.observations.current,...input.observations.historical].flatMap(g=>g.packets).reduce((s,p)=>s+p.bytes,0)},
      auditOnly:{additionalSuppressionAfterSourceStopped:afterSuppressed,
        additionalResource:afterSuppressed?(result.used??0):0,
        unreachableMove:step.action.type==='moveTo'&&result.reason==='unreachable',
        imageOnlySignature:hash(JSON.stringify(packets.map(p=>[p.sensorId,p.valid?p.image.sha256:null]))),
        stateAtDecision:states[index],
        visibleCues:packets.map(p=>({sensorId:p.sensorId,cues:p.cues})),
        finalOutcome:log.final.outcome,
        scope:'Privileged posthoc review. Not model input or an approved training label.'}});
  }
  const finalLedger=ledger.summarize(log.final.tick,{robot:log.final.robot,mapVersion:log.navigationSourceSha256});
  assert.ok(Math.abs(finalLedger.targets.reduce((s,t)=>s+t.resourceUsed,0)-log.final.outcome.resourceUsed)<1e-8);
  runs.push({kind,caseId:selected.caseId,run:selected.run,label:selected.label,rows:contexts.length-startRow,
    episodeSha256:hashFile(logPath),source:path.relative(output,logPath).split(path.sep).join('/'),
    sources,finalLedger});
}
const modelRows=reviews.filter(r=>r.kind==='vlm');
const signatures=new Map();
for(const row of reviews){const key=row.auditOnly.imageOnlySignature;if(!signatures.has(key))signatures.set(key,[]);signatures.get(key).push(row);}
const conflicts=[...signatures.entries()].filter(([,rows])=>new Set(rows.map(r=>r.auditOnly.stateAtDecision.abnormalActive)).size>1)
  .map(([signature,rows])=>({signature,rows:rows.map(r=>r.rowId),
    activeRowsAllAtOnsetBoundary:rows.filter(r=>r.auditOnly.stateAtDecision.abnormalActive).every(r=>r.auditOnly.stateAtDecision.onsetBoundary)}));
const report={schema:'fire-context-audit-v1',generatedAt:new Date().toISOString(),
  sourceEvaluations:evaluations.map(({name,sha256})=>({name,sha256})),
  summary:{runs:runs.length,decisions:contexts.length,modelDecisions:modelRows.length,
    ruleDecisions:reviews.length-modelRows.length,checkedImageFiles:checkedImages,uniqueImages:Object.keys(assets).length,
    exactProviderRequestsVerified:checkedCalls,modelUnreachableMoves:modelRows.filter(r=>r.auditOnly.unreachableMove).length,
    modelAdditionalSuppressionAfterSourceStopped:modelRows.filter(r=>r.auditOnly.additionalSuppressionAfterSourceStopped).length,
    modelAdditionalResource:modelRows.reduce((s,r)=>s+r.auditOnly.additionalResource,0),
    averageCurrentImages:reviews.reduce((s,r)=>s+r.contextCost.currentImages,0)/reviews.length,
    averageHistoryContextImages:reviews.reduce((s,r)=>s+r.contextCost.totalImages,0)/reviews.length,
    distinctSceneSourceAssetGroups:sourceAssets.size,newModelCalls:0,trainingStarted:false,reservedExecuted:0},
  trainingReadiness:{approvedLabels:0,independentTestProcesses:0,
    split:'All selected source runs are development data from the existing shared assets. No train/test split was invented.',
    next:'Review ambiguity examples and collect independent full processes before evaluating trained generalization.'},
  imageOnlyDiagnostic:{uniqueTriplets:signatures.size,identicalTripletsWithDifferentActiveState:conflicts,
    activeLabelDefinition:'Abnormal source enabled at or after configured onset and not suppressed. Exactly at onset, the rendered anomaly coefficient may still be zero.',
    scope:'Exact image hashes only, compared against decision-time simulator state. Onset-boundary conflicts do not demonstrate a temporal-learning advantage. No perception classifier or learning experiment; delayed observations may be stale.'},
  checks:['source content available in current tree or frozen snapshots','world replay','PNG hashes and sizes',
    'original provider request reconstruction','action receipts and total resource reconciliation',
    'public context with isolated audit annotations','past-only registered images','maximum two historical timestamps'],
  limits:['Offline context reconstruction is not a new policy rollout.','No image semantic judgment or human review was performed.',
    'Historical images increase request cost; token usage and behavioral gains are unmeasured.',
    'V3 builders are not connected to the live gateway.'],runs};
assert.equal(report.summary.modelAdditionalSuppressionAfterSourceStopped,7);
assert.equal(report.summary.modelUnreachableMoves,8);
assert.equal(report.summary.exactProviderRequestsVerified,123);
fs.mkdirSync(output,{recursive:true});
const products={
  'contexts.jsonl':contexts.map(r=>JSON.stringify(r)).join('\n')+'\n',
  'review.json':JSON.stringify(reviews,null,2),
  'assets.json':JSON.stringify(assets,null,2),
  'report.json':JSON.stringify(report,null,2),
};
for(const [name,text] of Object.entries(products)) fs.writeFileSync(path.join(output,name),text);
fs.writeFileSync(path.join(output,'README.md'),`# 动作与历史观测离线审计\n\n`+
  `核对 ${report.summary.runs} 个冻结开发回合、${report.summary.decisions} 个决策点（模型 ${report.summary.modelDecisions}，规则 ${report.summary.ruleDecisions}），${checkedImages} 张 PNG 文件记录，${checkedCalls} 次原始模型请求。没有新增模型调用或策略训练。\n\n`+
  `## 查看\n\n在项目根目录运行 \`npm run fire:context:review\`，打开 http://127.0.0.1:8207/ 。可以筛选追加处置、不可达移动与缺帧，并对照当前/历史原始图像、事实账本和实际回执。独立评分另放在可展开面板。\n\n`+
  `## 数据边界\n\n- contexts.jsonl：无评分的公开上下文，历史最多两个时刻；不是已审核示范。\n- review.json：含来源、实际动作和评估真值的独立审核资料，不能送入模型。\n- assets.json：文件解析索引，仅供本地复盘服务使用；请求中只有注册后的图像引用。\n- report.json / manifest.json：来源哈希、复核结果与产物哈希。\n\n`+
  `现有模型的 8 次不可达移动和 7 次源停止后追加处置均能重建；后者消耗 35 单位资源。加入两组历史后平均有效图片从 ${report.summary.averageCurrentImages.toFixed(2)} 张增加至 ${report.summary.averageHistoryContextImages.toFixed(2)} 张；这不是 token 用量或性能提升测量。\n\n`+
  `275 次决策只有 ${report.imageOnlyDiagnostic.uniqueTriplets} 组精确不同的当前三图。相同三图但状态标签不同的组数为 ${conflicts.length}；需检查是否属于异常开始边界或观测延迟，不能直接宣称历史能够解决。\n\n`+
  `全部资料共用 ${sourceAssets.size} 组房间/火场资产，独立测试过程数为 0；没有按相邻帧随机拆训练/测试。审核标签仍为 0。下一步先审核可观测性、扩充独立过程，再做同感知、同预算的时序策略对照。\n`);
const sourceFiles=['task-ledger.mjs','observation-memory.mjs','protocol-v3.mjs','audit-context.mjs',
  'context-review-server.mjs','context-review.html','context-review.mjs','context-review.css'];
const sourceSnapshot=path.join(output,'source');fs.mkdirSync(sourceSnapshot,{recursive:true});
for(const name of sourceFiles)fs.copyFileSync(path.join(root,'tools/fire-episode',name),path.join(sourceSnapshot,name));
fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify({schema:'fire-context-artifacts-v1',
  products:Object.fromEntries(Object.entries(products).map(([name,text])=>[name,hash(text)])),
  implementation:Object.fromEntries(sourceFiles.map(name=>[name,hashFile(path.join(root,'tools/fire-episode',name))]))},null,2));
console.log(JSON.stringify(report.summary,null,2));
