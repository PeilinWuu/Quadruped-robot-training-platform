import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Navigation,Episode,replay} from './episode-v2.mjs';
import {policyInput,validateAction,SENSOR_IDS} from './protocol.mjs';
import {DEVELOPMENT,manifest} from './suite.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const data=path.join(root,'outputs/fire_episode_v2'),runs=path.join(data,'runs');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const hash=p=>sha(fs.readFileSync(p));
const nav=new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
assert.equal(hash(path.join(root,nav.data.source)),nav.data.sourceSha256);
const manifestFile=path.join(root,'tools/fire-episode/suite-manifest.json');
assert.deepEqual(read(manifestFile),manifest());
const volumeDir=path.join(root,'outputs/fire_episode_v1/volume'),volume=read(path.join(volumeDir,'metadata.json'));
assert.equal(hash(volume.pyroLook.referenceHip),volume.pyroLook.referenceSha256);
for(const f of volume.frames)assert.equal(hash(path.join(volumeDir,f.file)),f.sha256);
const all=[],latest=new Map();
for(const name of fs.readdirSync(runs).sort()){
 const folder=path.join(runs,name),file=path.join(folder,'episode.json');if(!fs.existsSync(file))continue;
 const log=read(file);if(log.schema!=='fire-episode-v2')continue;
 // Reserved outcomes must never enter development analysis or demonstration exports.
 assert.equal(log.suite.split,'development');
 const c=DEVELOPMENT.find(c=>c.id===log.suite.caseId);assert.ok(c,'unknown development case');
 assert.equal(log.manifestSha256,hash(manifestFile));assert.equal(log.suite.version,manifest().version);
 assert.deepEqual(log.config,new Episode(nav,c.config,c.seed).config);assert.equal(log.seed,c.seed);
 const replayed=JSON.parse(JSON.stringify(replay(log,nav).state()));
 // Math.exp can differ by one ULP across browser/Node V8 builds. Only continuous
 // render fields get tolerance; ticks, actions, resources and scoring stay exact.
 for(const [k,v] of Object.entries(replayed.fields))assert.ok(Math.abs(v-log.final.fields[k])<=1e-12,'replay field '+k);
 assert.deepEqual({...replayed,fields:null},{...log.final,fields:null},'replay '+name);
 assert.ok(log.validation.pass);assert.deepEqual(log.validation.runtimeErrors,[]);
 assert.equal(log.observations.length%3,0);
 for(let i=0;i<log.observations.length;i+=3){
  const group=log.observations.slice(i,i+3);assert.deepEqual(group.map(o=>o.sensorId),SENSOR_IDS);
  assert.equal(new Set(group.map(o=>o.tick)).size,1);
  for(const o of group){
   assert.equal(o.episodeId,log.runId);assert.equal(o.tick*.05,o.simTime);
   if(!o.valid){assert.equal(o.image,null);assert.deepEqual(o.cues,{});continue;}
   assert.match(o.image.file,/^sensor-\d+\.png$/);const bytes=fs.readFileSync(path.join(folder,o.image.file));
   assert.equal(sha(bytes),o.image.sha256);assert.equal(bytes.length,o.image.bytes);
   assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
   assert.equal(bytes.readUInt32BE(16),o.width);assert.equal(bytes.readUInt32BE(20),o.height);
  }
 }
 if(!log.policySteps?.length){all.push({run:name,caseId:c.id,category:'manual-diagnostic',replay:true,selected:false});continue;}
 assert.equal(log.policySteps.length,log.commands.length);
 for(let i=0;i<log.policySteps.length;i++){
  const s=log.policySteps[i];assert.equal(validateAction(s.action),null);assert.deepEqual({tick:s.tick,action:s.action},log.commands[i]);
  assert.equal(s.proprioception.tick,s.tick);assert.equal(s.proprioception.simTime,s.tick*.05);
  assert.deepEqual(s.history,log.policySteps.slice(Math.max(0,i-20),i).map(h=>({tick:h.tick,action:h.action,result:h.result})));
  assert.equal(s.observationIndices.length,3);const ps=s.observationIndices.map(j=>log.observations[j]);assert.deepEqual(ps.map(p=>p.sensorId),SENSOR_IDS);
  assert.ok(ps.every(p=>p.tick<=s.tick));
  const event=log.events.find(e=>e.type==='observe'&&JSON.stringify(e.observationIndices)===JSON.stringify(s.observationIndices));assert.ok(event);
  assert.ok(log.events.indexOf(event)<log.events.findIndex(e=>e.type==='command'&&e.tick===s.tick&&JSON.stringify(e.action)===JSON.stringify(s.action)));
 }
 const sourceMatches=Object.entries(log.implementation).every(([f,h])=>hash(path.join(root,'tools/fire-episode',f))===h);
 const entry={run:name,caseId:c.id,label:c.label,sourceMatches,images:log.observations.filter(o=>o.valid).length,missing:log.observations.filter(o=>!o.valid).length,steps:log.policySteps.length,replay:true,...log.final.outcome};
 all.push(entry);if(sourceMatches)latest.set(c.id,{entry,log,folder});
}
assert.equal(latest.size,DEVELOPMENT.length,'run all 12 development cases with current implementation');
const chosen=DEVELOPMENT.map(c=>latest.get(c.id)),rows=[],review=[],assets={};
for(const {entry,log,folder} of chosen){
 const trajectory=sha(Buffer.from(log.runId)).slice(0,16);
 for(let i=0;i<log.policySteps.length;i++){
  const s=log.policySteps[i],packets=s.observationIndices.map(j=>{
   const p=structuredClone(log.observations[j]);if(p.valid){const assetId=p.image.sha256;assets[assetId]={path:path.relative(data,path.join(folder,p.image.file)).replaceAll('\\','/'),sha256:assetId,bytes:p.image.bytes};p.image={file:`asset:${assetId}`,sha256:assetId,bytes:p.image.bytes};}return p;
  });
  const input=policyInput(s.proprioception,packets,s.history);
  const json=JSON.stringify(input);for(const key of ['"cues"','"scenario"','"seed"','"outcome"','"caseId"','"episodeId"','"config"'])assert.ok(!json.includes(key),key);
  const id=`${trajectory}-${String(i).padStart(3,'0')}`;
  rows.push({id,trajectory,reviewStatus:'unreviewed',input,output:s.action});
  review.push({id,trajectory,caseId:entry.caseId,run:entry.run,step:i,reviewStatus:'unreviewed',eligibleForTraining:false,episodeOutcome:log.final.outcome,reason:log.decisions[i]?.reason??'',checks:['Inspect all available sensor images','Check action from observable history only','Reject or correct unsafe or unsupported conclusions']});
 }
}
const entries=chosen.map(c=>c.entry),count=k=>entries.filter(e=>e[k]).length;
const result={schema:'fire-development-evaluation-v2',generatedAt:new Date().toISOString(),manifestSha256:hash(manifestFile),scope:manifest().reservation,
 selectedRuns:entries,allRuns:all,summary:{cases:entries.length,success:count('success'),falseClearance:count('falseClearance'),unresolved:count('unresolved'),sourceSuppressed:count('sourceSuppressed'),unnecessaryResponse:entries.filter(e=>e.misappliedResource>1e-8).length,images:entries.reduce((s,e)=>s+e.images,0),missing:entries.reduce((s,e)=>s+e.missing,0),candidateSteps:rows.length,reviewedTrainingSteps:0,reservedExecuted:0},assetsVerified:{volumeFrames:volume.frames.length,apartmentSha256:nav.data.sourceSha256},checks:['replay','PNG hashes and dimensions','sensor synchronization and missing packets','manifest/config/seed','implementation provenance','policy steps/actions/history','development-only sanitized export']};
fs.mkdirSync(path.join(data,'candidates'),{recursive:true});
const write=(name,value)=>fs.writeFileSync(path.join(data,name),typeof value==='string'?value:JSON.stringify(value,null,2));
write('evaluation.json',result);write('candidates/steps.jsonl',rows.map(r=>JSON.stringify(r)).join('\n')+'\n');write('candidates/review.json',review);write('candidates/assets.json',assets);
write('candidates/sample-request.json',{purpose:'Offline provider-independent request; resolve asset references to PNG bytes before any future API use',input:rows.find(r=>r.input.packets.every(p=>p.valid)).input,expectedResponse:{type:'wait',duration:3},responseNote:'Example of syntax only, not a label for this observation'});
write('evaluation.md',`# V2 规则基线开发回合检查\n\n生成时间：${result.generatedAt}\n\n同一公寓及火场资产的开发条件，不是独立测试集成功率。6 个保留组合未执行。模型实测另见 model-evaluation.md。\n\n|条件|结论|完成目标|时间/s|资源|PNG|缺帧|\n|---|---|---|---:|---:|---:|---:|\n${entries.map(e=>`|${e.caseId} ${e.label}|${e.conclusion}|${e.success?'是':'否'}|${e.elapsed.toFixed(2)}|${e.resourceUsed.toFixed(2)}|${e.images}|${e.missing}|`).join('\n')}\n\n误报完成 ${count('falseClearance')}；未确认 ${count('unresolved')}；正常/错误目标/活动期前的处置 ${result.summary.unnecessaryResponse} 个回合（不覆盖全部重复处置浪费）。全部选中回合通过重放、图像与源文件哈希、同步与输入边界检查。\n\n导出 ${rows.length} 条待人工审核规则动作候选，来自 ${entries.length} 个完整开发回合。包含失败轨迹，不自动作为训练标签。已审核训练样本为 0，未开始训练。review.json 保存评分及人工审核队列，不能作为模型输入。steps.jsonl 仅 input 字段可进入模型；assets.json 由本地解析器查找图像，不发送路径/回合信息。\n`);
console.log(JSON.stringify(result.summary,null,2));
