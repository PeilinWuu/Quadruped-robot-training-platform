import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {Navigation,Episode,replay} from './episode-v2.mjs';
import {DEVELOPMENT,manifest} from './suite.mjs';
import {SENSOR_IDS,validateAction} from './protocol.mjs';
import {hash,sanitizeInput,requestBody,parseAction} from './model-gateway.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),data=path.join(root,'outputs/fire_episode_v2');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8')),hashFile=f=>hash(fs.readFileSync(f));
const config=read(path.join(root,'tools/fire-episode/model-config.json')),prompt=fs.readFileSync(path.join(root,'tools/fire-episode/model-prompt.txt'),'utf8');
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
assert.equal(hashFile(path.join(root,nav.data.source)),nav.data.sourceSha256);
const manifestPath=path.join(root,'tools/fire-episode/suite-manifest.json');assert.deepEqual(read(manifestPath),manifest());
const rules=read(path.join(data,'evaluation.json')),all=[],selected=new Map(),referenced=new Set();
for(const name of fs.readdirSync(path.join(data,'model_runs')).sort()){
 const folder=path.join(data,'model_runs',name),file=path.join(folder,'episode.json');if(!fs.existsSync(file))continue;
 const log=read(file),c=DEVELOPMENT.find(c=>c.id===log.suite.caseId);assert.ok(c);assert.equal(log.suite.split,'development');assert.equal(log.policyKind,'vlm');
 assert.equal(log.manifestSha256,hashFile(manifestPath));assert.deepEqual(log.config,new Episode(nav,c.config,c.seed).config);assert.equal(log.seed,c.seed);
 assert.ok(log.validation.pass);assert.deepEqual(log.validation.runtimeErrors,[]);assert.equal(log.final.done,true);
 const state=JSON.parse(JSON.stringify(replay(log,nav).state()));for(const [k,v] of Object.entries(state.fields))assert.ok(Math.abs(v-log.final.fields[k])<=1e-12);
 assert.deepEqual({...state,fields:null},{...log.final,fields:null});
 assert.equal(log.observations.length%3,0);
 for(let i=0;i<log.observations.length;i+=3){const group=log.observations.slice(i,i+3);assert.deepEqual(group.map(p=>p.sensorId),SENSOR_IDS);assert.equal(new Set(group.map(p=>p.tick)).size,1);
  for(const p of group){assert.equal(p.simTime,p.tick*.05);assert.equal(p.episodeId,log.runId);if(!p.valid){assert.equal(p.image,null);assert.deepEqual(p.cues,{});continue;}
   assert.match(p.image.file,/^sensor-\d+\.png$/);const bytes=fs.readFileSync(path.join(folder,p.image.file));assert.equal(hash(bytes),p.image.sha256);assert.equal(bytes.length,p.image.bytes);assert.equal(bytes.readUInt32BE(16),960);assert.equal(bytes.readUInt32BE(20),540);
  }
 }
 assert.equal(log.policySteps.length,log.commands.length);assert.ok(log.modelRun.calls.length<=config.maxCallsPerEpisode);assert.equal(log.modelRun.promptSha256,hash(prompt));assert.equal(log.modelRun.configSha256,hash(JSON.stringify(config)));
 const callIds=log.modelRun.calls.map(c=>c.callId).filter(Boolean);assert.equal(new Set(callIds).size,callIds.length);
 const calls=new Map(log.modelRun.calls.map(c=>[c.callId,c])),latencies=[],usage={prompt_tokens:0,completion_tokens:0,total_tokens:0};let failed=0,supervisor=0;
 const commandEvents=log.events.filter(e=>e.type==='command');
 for(let i=0;i<log.policySteps.length;i++){
  const s=log.policySteps[i];assert.deepEqual({tick:s.tick,action:s.action},log.commands[i]);assert.equal(validateAction(s.action),null);
  assert.deepEqual(s.history,log.policySteps.slice(Math.max(0,i-20),i).map(s=>({tick:s.tick,action:s.action,result:s.result})));
  const packets=s.observationIndices.map(j=>log.observations[j]);assert.deepEqual(packets.map(p=>p.sensorId),SENSOR_IDS);assert.equal(s.tick-packets[0].tick,Math.ceil(log.config.decisionLatency/.05));
  const observe=log.events.find(e=>e.type==='observe'&&JSON.stringify(e.observationIndices)===JSON.stringify(s.observationIndices));assert.ok(observe);assert.ok(log.events.indexOf(observe)<log.events.indexOf(commandEvents[i]));
  if(s.source==='supervisor'){supervisor++;assert.deepEqual(s.action,{type:'report',conclusion:'unresolved'});}
  if(!s.modelCallId){assert.equal(s.source,'supervisor');continue;}
  const trace=read(path.join(data,'model_calls',s.modelCallId+'.json'));referenced.add(s.modelCallId);const receipt=calls.get(s.modelCallId);assert.ok(receipt);assert.equal(trace.callId,receipt.callId);assert.equal(trace.latencyMs,receipt.latencyMs);assert.equal(trace.ok,receipt.ok);
  assert.equal(trace.model,config.model);assert.equal(trace.baseUrl,config.baseUrl);assert.equal(trace.promptSha256,hash(prompt));assert.equal(trace.configSha256,hash(JSON.stringify(config)));
  const full=packets.map(p=>({...p,image:p.valid?'data:image/png;base64,'+fs.readFileSync(path.join(folder,p.image.file)).toString('base64'):null}));
  const input=sanitizeInput({proprioception:s.proprioception,packets:full,history:s.history});assert.equal(hash(JSON.stringify(requestBody(input,config,prompt))),trace.requestSha256);
  for(const p of input.packets)if(p.valid){const b=Buffer.from(p.image.slice(22),'base64');p.image={sha256:hash(b),bytes:b.length};}
  assert.deepEqual(trace.input,input);assert.equal(receipt.captureTick,packets[0].tick);assert.equal(receipt.decisionTick,s.tick);
  if(trace.ok){assert.equal(s.source,'model');assert.deepEqual(parseAction(JSON.parse(trace.responseText)),s.action);assert.deepEqual(trace.action,s.action);}else{failed++;assert.equal(s.source,'supervisor');}
  latencies.push(trace.latencyMs);for(const k of Object.keys(usage))usage[k]+=trace.usage?.[k]??0;
 }
 const sourceMatches=Object.entries(log.implementation).every(([f,h])=>hashFile(path.join(root,'tools/fire-episode',f))===h);
 const afterSourceStopped=[];
 for(let i=0;i<log.policySteps.length;i++){const s=log.policySteps[i];if(s.action.type!=='suppress')continue;
  const lastSourceEvent=log.events.filter(e=>e.sequence<commandEvents[i].sequence&&['source-suppressed','source-reignited'].includes(e.type)).at(-1);
  if(lastSourceEvent?.type==='source-suppressed')afterSourceStopped.push({tick:s.tick,target:s.action.target,resourceUsed:s.result?.used??0});
 }
 const actionAudit={unreachableMoves:log.policySteps.filter(s=>s.action.type==='moveTo'&&s.result?.reason==='unreachable').length,afterSourceStopped,afterSourceStoppedResource:afterSourceStopped.reduce((s,a)=>s+a.resourceUsed,0),scope:'Privileged evaluation only: whole additional actions started after source suppression; excludes remainder of the original skill, not visible to policy.'};
 const entry={run:name,caseId:c.id,label:c.label,sourceMatches,...log.final.outcome,actionAudit,calls:log.modelRun.calls.length,failedCalls:failed,supervisorActions:supervisor,wallLatencyMs:latencies.reduce((a,b)=>a+b,0),latencies,usage,images:log.observations.filter(p=>p.valid).length,stopReason:log.modelRun.stopReason,replay:true};all.push(entry);if(sourceMatches)selected.set(c.id,entry);
}
const partial=process.argv.includes('--partial');if(!partial)assert.equal(selected.size,12,'all 12 development conditions required');
const entries=DEVELOPMENT.map(c=>selected.get(c.id)).filter(Boolean),count=k=>entries.filter(e=>e[k]).length,latencies=entries.flatMap(e=>e.latencies).sort((a,b)=>a-b);
const callFiles=fs.readdirSync(path.join(data,'model_calls')).filter(f=>f.endsWith('.json')),allCalls=callFiles.map(f=>read(path.join(data,'model_calls',f)));
const sumUsage=list=>Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens'].map(k=>[k,list.reduce((s,c)=>s+(c.usage?.[k]??0),0)]));
const total=(xs,key)=>xs.reduce((sum,x)=>sum+x[key],0);
const comparison={rule:{cases:rules.selectedRuns.length,success:rules.summary.success,resourceUsed:total(rules.selectedRuns,'resourceUsed')},model:{cases:entries.length,success:count('success'),resourceUsed:total(entries,'resourceUsed'),unreachableMoves:entries.reduce((s,e)=>s+e.actionAudit.unreachableMoves,0),afterSourceStoppedActions:entries.reduce((s,e)=>s+e.actionAudit.afterSourceStopped.length,0),afterSourceStoppedResource:entries.reduce((s,e)=>s+e.actionAudit.afterSourceStoppedResource,0)},scope:'Whole systems: rule sees mapped-object pixel cues; model sees current raw images and action history. Not a learned-policy ablation.'};
const result={schema:'fire-model-evaluation-v1',generatedAt:new Date().toISOString(),model:config.model,baseUrl:config.baseUrl,promptSha256:hash(prompt),config,comparison,complete:entries.length===12,scope:'development only; single stochastic rollout per condition; same apartment/cache; provider model identity is reported, not independently attested',
 summary:{cases:entries.length,success:count('success'),falseClearance:count('falseClearance'),unresolved:count('unresolved'),misappliedResponseEpisodes:entries.filter(e=>e.misappliedResource>1e-8).length,failedCalls:entries.reduce((s,e)=>s+e.failedCalls,0),supervisorActions:entries.reduce((s,e)=>s+e.supervisorActions,0),calls:entries.reduce((s,e)=>s+e.calls,0),usage:sumUsage(entries),meanCallLatencyMs:latencies.length?latencies.reduce((a,b)=>a+b,0)/latencies.length:null,p95CallLatencyMs:latencies.length?latencies[Math.ceil(latencies.length*.95)-1]:null,reservedExecuted:0,trainingStarted:false},
 selectedRuns:entries,allRuns:all,allApiCalls:{count:allCalls.length,responseModels:[...new Set(allCalls.map(c=>c.responseModel).filter(Boolean))],usage:sumUsage(allCalls),unreferencedCalls:allCalls.filter(c=>!referenced.has(c.callId)).map(c=>({callId:c.callId,ok:c.ok,latencyMs:c.latencyMs,role:'standalone connectivity probe or unattached diagnostic'}))},checks:['world replay','PNG hashes and dimensions','strict actions','synchronized sensor groups','public history','provider response to executed action','reconstructed exact request SHA256','image binding','prompt/config/source provenance','no reserved conditions']};
fs.writeFileSync(path.join(data,'model-evaluation.json'),JSON.stringify(result,null,2));
const md=`# gpt-6-luna 开发回合实测\n\n${result.generatedAt}\n\n通过用户指定网关调用，模型名称由服务返回；没有独立验证底层模型身份。${entries.length}/12 个开发条件，保留组合未执行，尚未训练。\n\n|条件|规则结论|模型结论|模型完成目标|误报完成|仿真时间/s|资源|调用数|网络累计/s|\n|---|---|---|---|---|---:|---:|---:|---:|\n${entries.map(e=>`|${e.caseId} ${e.label}|${rules.selectedRuns.find(r=>r.caseId===e.caseId)?.conclusion??'无'}|${e.conclusion}|${e.success?'是':'否'}|${e.falseClearance?'是':'否'}|${e.elapsed.toFixed(2)}|${e.resourceUsed.toFixed(2)}|${e.calls}|${(e.wallLatencyMs/1000).toFixed(1)}|`).join('\n')}\n\n模型完成目标 ${count('success')}，未确认 ${count('unresolved')}，误报完成 ${count('falseClearance')}。调用/解析失败 ${result.summary.failedCalls}；由本地预算或故障终止的动作 ${result.summary.supervisorActions}，不冒充模型动作。\n\n本表选择每个条件的最后一次当前版本回合；allRuns 保留所有尝试。首次连通探针和额外冒烟回合的消耗列在 allApiCalls，不混入这 12 回合的用量。网络等待时世界暂停；套件固定模拟延迟单独推进，因此网络耗时不是火场响应时间。输入为三路当前图像与最近 20 个公开动作/回执，不含规则 cues、条件标签或评分；没有历史图片或显式视觉记忆。规则与模型比较的是完整感知决策系统，不能孤立归因于策略学习。\n\n使用 low reasoning、最多 1024 completion tokens、单回合最多 36 次调用。一次随机运行不构成稳定成功率；所有响应和错误均留档。misappliedResource 仅统计正常/错误目标/活动期前的处置消耗，不覆盖全部重复处置浪费。\n`;
const details=`\n## 调用与行为审查\n\n选中开发批次共 ${result.summary.calls} 次调用，服务报告 ${result.summary.usage.total_tokens.toLocaleString('en-US')} tokens；平均请求耗时 ${(result.summary.meanCallLatencyMs/1000).toFixed(2)} s，P95 ${(result.summary.p95CallLatencyMs/1000).toFixed(2)} s。含连通探针及额外冒烟回合，本次目录累计 ${result.allApiCalls.count} 次调用、${result.allApiCalls.usage.total_tokens.toLocaleString('en-US')} tokens；不据官方定价推算第三方费用。\n\n规则资源总消耗 ${comparison.rule.resourceUsed.toFixed(2)}，模型 ${comparison.model.resourceUsed.toFixed(2)}。模型有 ${comparison.model.unreachableMoves} 次不可达移动；从评估真值审查，有 ${comparison.model.afterSourceStoppedActions} 次完整追加处置在源已被抑制后开始，共用 ${comparison.model.afterSourceStoppedResource.toFixed(2)} 资源。此审查仅用于事后评价，不给策略看真值；不把原始技能尚未结束的尾段算作新的追加动作。\n\n目前不能得出模型整体优于规则的结论。下一步先审核 D09 的正常判定、重复处置和不可达动作，再对历史图像/结构化时序状态做受控消融，固定感知条件比较策略学习收益。保留组合在配置冻结后另行运行；当前未训练。\n`;
fs.writeFileSync(path.join(data,'model-evaluation.md'),md+details);console.log(JSON.stringify(result.summary,null,2));
