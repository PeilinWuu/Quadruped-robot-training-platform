import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {Episode as EpisodeV2} from './episode-v2.mjs';
import {ThermalEpisode,Navigation,replayThermal} from './episode-v3-thermal.mjs';
import {hash} from './model-gateway.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const nav=new Navigation(JSON.parse(fs.readFileSync(path.join(root,'outputs/fire_episode_v1/navigation.json'))));
const out=path.join(root,'outputs/fire_episode_v3/thermal-prototype');
const actions=[{type:'wait',duration:6},{type:'moveTo',viewpoint:'operate'},
  {type:'suppress',target:'tv',duration:5},{type:'wait',duration:30}];
const conditions=[['effective',{}],['ineffective',{effectiveness:0}],['partial',{effectiveness:.4}],
  ['slow-cooling',{cooling:14}],['reignition',{reignite:true}]];
function run(Engine,config,name) {
  const e=new Engine(nav,{scenario:'tv',...config},17,name),samples=[],receipts=[];
  for(const action of actions){
    assert.equal(e.command(action).ok,true);
    while(e.pending&&!e.done){e.step();samples.push({tick:e.tick,time:e.time,heat:e.fields().heat,flame:e.fields().flame,
      sourceSuppressed:e.extinguishedAt!==null,resources:e.resources});}
    receipts.push(structuredClone(e.lastResult));
  }
  return {log:e.export(),samples,receipts};
}
const comparisons=[];
for(const [condition,config]of conditions) {
  const v2=run(EpisodeV2,config,condition+'-v2'),prototype=run(ThermalEpisode,config,condition+'-prototype');
  assert.deepEqual(v2.receipts,prototype.receipts);
  assert.deepEqual(v2.log.commands,prototype.log.commands);
  assert.deepEqual(v2.log.events.filter(e=>e.type!=='reset'),prototype.log.events.filter(e=>e.type!=='reset'));
  assert.deepEqual(replayThermal(prototype.log,nav).state(),prototype.log.final);
  const event=prototype.log.events.find(e=>e.type==='source-reignited');
  const jump=run=>{if(!event)return null;const a=run.samples.find(s=>s.tick===event.tick-1),b=run.samples.find(s=>s.tick===event.tick);
    return {before:a.heat,after:b.heat,change:b.heat-a.heat};};
  comparisons.push({condition,config,sourceEvents:v2.log.events.filter(e=>e.type.startsWith('source-')),
    identicalCommandsAndReceipts:true,prototypeReplay:true,reignitionJump:{v2:jump(v2),prototype:jump(prototype)},
    lastHeat:{v2:v2.samples.at(-1).heat,prototype:prototype.samples.at(-1).heat},
    v2:{samples:v2.samples},prototype:{samples:prototype.samples}});
}
const reheat=comparisons.find(c=>c.condition==='reignition');
assert.ok(reheat.reignitionJump.v2.change>.5);
assert.ok(Math.abs(reheat.reignitionJump.prototype.change)<.02);
const sourceFiles=['episode-v1.mjs','episode-v2.mjs','protocol.mjs','episode-v3-thermal.mjs','diagnose-thermal-v3.mjs'];
const report={schema:'fire-thermal-prototype-check-v1',generatedAt:new Date().toISOString(),
  scope:'Five paired scripted state-transition probes. No rendering, policy learning, online model calls or real thermal validation.',
  method:{state:'relative surface heat h in [0,1]',drive:'visible source coefficient from the abstract model, averaged over adjacent fixed ticks',
    update:'h_next = drive + (h - drive) * exp(-dt / tau)',
    timeConstant:'heating if drive > h; cooling otherwise',dt:.05,defaultHeatingSeconds:4,defaultCoolingSeconds:7,
    interpretation:'A first-order response proxy, not Celsius, calibrated energy balance, or thermal radiation.'},
  summary:{pairedConditions:comparisons.length,sourceActionsAndReceiptsUnchanged:true,prototypeReplaysPassed:comparisons.length,
    v2ReignitionJump:reheat.reignitionJump.v2.change,prototypeReignitionJump:reheat.reignitionJump.prototype.change,
    newModelCalls:0,trainingStarted:false,reservedExecuted:0,liveV2Changed:false},
  limitations:['This removes one discontinuity, not every simulation shortcut.',
    'The same cached geometry, source timing, dose threshold and smoke transition remain inherited from V2.',
    'No additional independent fire processes or layouts have been generated.',
    'The prototype is not connected to the browser renderer, model gateway, or benchmark.',
    'Behavioral gains and sim-to-real validity remain untested.'],
  implementation:Object.fromEntries(sourceFiles.map(f=>[f,hash(fs.readFileSync(path.join(root,'tools/fire-episode',f)))])),
  comparisons:comparisons.map(({v2,prototype,...summary})=>summary)};
fs.mkdirSync(path.join(out,'source'),{recursive:true});
for(const f of sourceFiles)fs.copyFileSync(path.join(root,'tools/fire-episode',f),path.join(out,'source',f));
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(out,'timelines.json'),JSON.stringify(comparisons));
fs.writeFileSync(path.join(out,'README.md'),`# 连续相对热状态实验原型\n\n`+
  `V2 的复燃会把热状态直接设回 1。这个独立原型让表面热状态追随热源驱动连续变化，支持升温和冷却使用不同时间常数；部分处置也能在停止阈值前影响后续热状态。状态在 [0,1] 内，不代表摄氏温度。\n\n`+
  `原型代码：tools/fire-episode/episode-v3-thermal.mjs。运行 \`npm run fire:thermal:diagnose\`；单独测试 \`npm run fire:thermal:test\`。\n\n`+
  `5 组成对脚本分别检查标准、失效、部分有效、慢冷却和复燃。相同命令、执行回执和源事件保持一致，5 组原型回放均通过。复燃步长内的热状态变化由 V2 的 ${report.summary.v2ReignitionJump.toFixed(6)} 变为原型的 ${report.summary.prototypeReignitionJump.toFixed(6)}。\n\n`+
  `这是状态转移检查，不是完整图像或机器人闭环实验。尚未接入渲染器、在线模型或正式评测；没有新训练或实机验证。它没有消除同一缓存、固定阈值和固定事件时序等其他捷径。下一步需把新版本显式接入渲染并审核实际多视角图像，再讨论策略训练。\n`);
console.log(JSON.stringify(report.summary,null,2));
