// Simulator-state probes only. These are not rendered sensor experiments or training examples.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Episode,Navigation} from './episode-v2.mjs';
import {hash} from './model-gateway.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const nav=new Navigation(JSON.parse(fs.readFileSync(path.join(root,'outputs/fire_episode_v1/navigation.json'))));
const out=path.join(root,'outputs/fire_episode_v3/transition-diagnostic');
const snapshot=e=>({tick:e.tick,time:e.time,fields:e.fields(),sourceSuppressed:e.extinguishedAt!==null,
  thermalAvailable:e.sensorAvailable('robot-thermal'),robot:[...e.robot],resources:e.resources});
function execute(e,action,samples=[]){assert.equal(e.command(action).ok,true);while(e.pending&&!e.done){e.step();samples.push(snapshot(e));}return structuredClone(e.lastResult);}
function probe(name,config){
  const e=new Episode(nav,{scenario:'tv',...config},17,'diagnostic-'+name),samples=[snapshot(e)];
  const receipts=[];
  for(const action of [{type:'wait',duration:6},{type:'moveTo',viewpoint:'operate'},
    {type:'suppress',target:'tv',duration:5},{type:'wait',duration:30}]) receipts.push({action,result:execute(e,action,samples)});
  return {name,config:e.config,receipts,samples,events:e.events.filter(v=>['source-suppressed','source-reignited'].includes(v.type))};
}
const probes=[probe('effective',{}),probe('ineffective',{effectiveness:0}),probe('slow-cooling',{cooling:14}),
  probe('reignition',{reignite:true}),probe('thermal-dropout',{thermalDropout:[8,25]})];
const effective=probes[0],ineffective=probes[1],slow=probes[2],reignite=probes[3];
assert.deepEqual(effective.receipts[2],ineffective.receipts[2]);
const reignition=reignite.events.find(e=>e.type==='source-reignited');
assert.ok(reignition);
const justBefore=reignite.samples.find(s=>s.tick===reignition.tick-1),justAfter=reignite.samples.find(s=>s.tick===reignition.tick);
const lowHeat=row=>{const stop=row.events.find(e=>e.type==='source-suppressed');
  const sample=row.samples.find(s=>s.tick>=stop.tick&&s.fields.heat<.18);return {sourceStopTime:stop.simTime,
    firstHeatBelow018:sample?.time??null,delay:sample?sample.time-stop.simTime:null};};

const normal=new Episode(nav,{scenario:'stove'},17,'probe-normal');
const abnormal=new Episode(nav,{scenario:'stove-abnormal',onset:6},17,'probe-abnormal');
let firstStoveDifference=null;
while(normal.time<12){normal.step();abnormal.step();if(firstStoveDifference===null&&JSON.stringify(normal.fields())!==JSON.stringify(abnormal.fields()))firstStoveDifference=normal.time;}
assert.ok(firstStoveDifference>=6);
const partial=new Episode(nav,{scenario:'tv'},17,'probe-partial'),untreated=new Episode(nav,{scenario:'tv'},17,'probe-untreated');
for(const e of [partial,untreated]){execute(e,{type:'wait',duration:6});execute(e,{type:'moveTo',viewpoint:'operate'});}
execute(partial,{type:'suppress',target:'tv',duration:2});execute(untreated,{type:'wait',duration:2});
assert.equal(partial.extinguishedAt,null);assert.equal(partial.fields().heat,untreated.fields().heat);
assert.ok(partial.fields().flame<untreated.fields().flame);
const result={schema:'fire-transition-diagnostic-v1',generatedAt:new Date().toISOString(),
  scope:'State-transition probes using current V2 implementation. No image rendering, model calls, training, reserved evaluation, or physical validation.',
  sourceSha256:hash(fs.readFileSync(path.join(root,'tools/fire-episode/episode-v2.mjs'))),
  findings:{sameReceiptDifferentEffect:true,
    suppressionReceipt:effective.receipts[2].result,
    cooling:{normal:lowHeat(effective),slow:lowHeat(slow)},
    reignition:{tick:reignition.tick,time:reignition.simTime,heatBefore:justBefore.fields.heat,
      heatAfter:justAfter.fields.heat,jumpWithin005Seconds:justAfter.fields.heat-justBefore.fields.heat},
    partialSuppression:{heatTreated:partial.fields().heat,heatUntreated:untreated.fields().heat,
      flameTreated:partial.fields().flame,flameUntreated:untreated.fields().flame},
    normalAndAbnormalStoveFirstFieldDifferenceSeconds:firstStoveDifference,
    cachedSourceTimeAfter10Seconds:[...new Set(ineffective.samples.filter(s=>s.time>=10).map(s=>s.fields.sourceTime))]},
  readiness:[
    {pair:'failed suppression / successful but cooling',status:'abstract-transition-supported',limitation:'Visible distinguishability still needs image review; heat follows a deterministic exponential.'},
    {pair:'cooling / reignition',status:'supported-with-shortcut-risk',limitation:'Reignition resets relative heat to 1 in one step. Do not claim realistic heating dynamics.'},
    {pair:'active but occluded / suppressed residual',status:'not-established-as-a-matched-visual-pair',limitation:'A temporary occluder exists, but no matched image-pair rendering was performed here.'},
    {pair:'normal / abnormal stove before onset',status:'identical-fields-before-onset',limitation:'Future anomaly cannot be inferred from these equal fields alone. Rendering and visible nuisance cues require separate checks.'},
  ],
  recommendation:'Preserve V2 as a fixed baseline. Before training claims, add independently generated whole processes, review actual images, and design a separate version with continuous heating and varied post-action response. Keep time-only and current-frame baselines.',
};
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(result,null,2));
fs.writeFileSync(path.join(out,'timelines.json'),JSON.stringify(probes));
const f=result.findings;
fs.writeFileSync(path.join(out,'README.md'),`# 时序任务可辨识性检查\n\n这是当前 V2 的状态转移诊断，不是图像识别实验，也没有训练或调用模型。\n\n`+
  `- 相同处置命令的执行回执完全相同，但隐藏效果不同：必须借助后续观测。\n`+
  `- 标准降温在源停止后 ${f.cooling.normal.delay.toFixed(2)} s 首次低于相对热状态 0.18；慢速降温为 ${f.cooling.slow.delay.toFixed(2)} s。这是抽象转移参数，不是实测冷却时间。\n`+
  `- 复燃在 ${f.reignition.time.toFixed(2)} s 发生，热状态在一个 0.05 s 步长内从 ${f.reignition.heatBefore.toFixed(4)} 跳到 ${f.reignition.heatAfter}。它可能成为识别捷径。\n`+
  `- 部分处置会减弱可见火焰系数，但达到停止阈值前，热状态与未处置情况完全相同。\n`+
  `- 正常灶台与将来异常的灶台，在 ${f.normalAndAbnormalStoveFirstFieldDifferenceSeconds.toFixed(2)} s 前没有场字段差异；不能用将来的异常标签要求模型提前知道。\n`+
  `- 电视火场缓存的 sourceTime 在 10 s 后固定为 10；并非独立持续演化的火场过程。\n\n`+
  `下一步应先审核实际画面，建立独立完整过程，并将连续升温与变化的处置后响应放入新的环境版本。当前 V2 结果保持原样。训练时保留仅时钟/动作时间、当前帧和固定历史基线，检查是否只学到了固定脚本。\n`);
console.log(JSON.stringify(result.findings,null,2));
