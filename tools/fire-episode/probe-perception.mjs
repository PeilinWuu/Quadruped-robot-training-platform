import {readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {join, basename, relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {CandidateGateway} from './candidate-gateway.mjs';
import {hash, sanitizeInput, requestBody} from './model-gateway.mjs';
import {Navigation} from './episode-v2.mjs';
import {CandidateEpisode} from './candidate-episode.mjs';
import {ThermalEpisode} from './episode-v3-thermal.mjs';
import {Episode} from './episode-v2.mjs';

const root=fileURLToPath(new URL('../../', import.meta.url));
const app=join(root, 'outputs/fire_app_demo');
const v2=join(root, 'outputs/fire_episode_v2/runs');
const lab=join(root, 'outputs/fire_episode_v3/thermal-render/2026-11-16T03-36-31-645Z-22992b3b');
const output=join(app, 'perception-probe', new Date().toISOString().replace(/[:.]/g, '-'));
const read=path=>JSON.parse(readFileSync(path, 'utf8'));
const write=(path,data)=>writeFileSync(path, JSON.stringify(data,null,2));
const modelConfig=()=>({...read(join(root,'tools/fire-episode/model-config.json')),
 ...read(join(root,'tools/fire-episode/demo-model.json'))});

export function requireCredential(provider='default'){
 const status=execFileSync('powershell.exe',['-NoProfile','-File',join(root,'tools/fire-episode/model-credential.ps1'),'-Mode','Status','-Provider',provider],{encoding:'utf8',windowsHide:true}).trim();
 if(status!=='True')throw Error('DPAPI credential unavailable. Run powershell.exe -NoProfile -File tools/fire-episode/model-credential.ps1 -Mode Set');
}

function diagnose(){
 const runs=[];
 const runsDir=join(app,'runs');
 for(const dir of readdirSync(runsDir,{withFileTypes:true})){
  if(!dir.isDirectory())continue;
  const file=join(runsDir,dir.name,'episode.json');
  if(!existsSync(file))continue;
  const run=read(file);
  const calls=run.modelRun?.calls??[];
  if(!calls.some(c=>c.callId))continue;
  const steps=run.policySteps??[],outcome=run.final.outcome;
  let moveStreak=0,maxMoveStreak=0;
  for(const {action,source} of steps){
   if(source==='supervisor')continue;
   moveStreak=['moveTo','visualMove'].includes(action.type)?moveStreak+1:0;
   maxMoveStreak=Math.max(maxMoveStreak,moveStreak);
  }
  const categories={
   staleReport:calls.filter(c=>c.action?.type==='report'&&c.discardReason==='stale-state-sensitive-proposal').length,
   staleNonReport:calls.filter(c=>c.action?.type!=='report'&&c.discardReason==='stale-state-sensitive-proposal').length,
   staleCandidate:steps.filter(s=>s.result?.reason==='stale-or-unknown-candidate').length,
   consecutiveMoves:maxMoveStreak>=3?maxMoveStreak:0,
   prematureObservation:calls.filter(c=>c.requestDuringLocalTask&&steps.some(s=>{
    const task=s.localTool??s.execution;
    const began=task?.startedTick??s.startedTick??s.decisionTick??s.tick;
    return ['wait','survey','suppress','suppressAndVerify'].includes(s.action.type)&&
     c.captureTick-began>=20&&c.captureTick-began<40;
   })).length,
   timeoutWithoutVerification:Number(outcome?.conclusion==='timeout'&&!outcome.verified&&!outcome.normalVerified),
   modelOrInputFailure:calls.filter(c=>!c.ok).length,
  };
  runs.push({run:dir.name,caseId:run.suite?.caseId,environment:run.environment,model:run.modelRun.model,
   conclusion:outcome?.conclusion,success:outcome?.success,stopReason:run.modelRun.stopReason,
   calls:calls.length,categories});
 }
 return runs;
}

const samples=[
 ['tv-ignition',join(app,'runs/2026-12-01T06-50-49-052Z-4d81e0aa'),'tv',[0,202]],
 ['post-treatment-cooling',join(lab,'effective-continuous'),'tv',[266,446]],
 ['late-cooling',join(lab,'effective-continuous'),'tv',[446,866]],
 ['reignition',join(lab,'reignition-continuous'),'tv',[326,386]],
 ['D09-screen-change',join(v2,'2026-11-12T09-39-44-473Z-534bbd'),'tv',[0,60]],
 ['D10-normal-cooking',join(v2,'2026-11-12T09-39-46-841Z-afa04d'),'stove',[60,240]],
 ['D11-abnormal-occluded',join(app,'runs/2026-11-17T11-33-26-273Z-dbae66a4'),'stove',[120]],
 ['D11-abnormal-visible',join(app,'runs/2026-11-17T11-33-26-273Z-dbae66a4'),'stove',[144]],
 ['D11-active-thermal-occluded',join(v2,'2026-11-12T09-39-53-916Z-c5b666'),'stove',[180]],
];
const fields={
 rgbTargetVisible:['yes','no','uncertain'],
 rgbAbnormal:['yes','no','uncertain'],
 thermal:['cold','medium','high','occluded-or-unjudgeable'],
 trend:['rising','falling','stable','unjudgeable'],
};
const prompt=`You are labeling observations from a simulated apartment. Judge only the supplied fixed RGB, robot RGB and relative surface thermal PNGs for the named target. Use both RGB views. Judge the current frame unless asked for a trend. Dark background or an obstructed surface is unjudgeable, not cold. The surface palette progresses from dark violet through orange to yellow; approximate fractions <0.18 are cold, 0.18 to <0.50 are medium, and >=0.50 are high. The image is not calibrated temperature. With both thermal frames compare the visible target surface, allowing a small tolerance for stable. If either surface cannot be judged, or there is only one frame, answer unjudgeable for trend. For rgbAbnormal look for apparent abnormal smoke or flame. Normal blue burner flames, room colors, and a TV screen change alone are not abnormal.
Return a JSON object with exactly four keys. Each value must be ONE string. Allowed strings by key: ${Object.entries(fields).map(([key,values])=>key+' = '+values.join(' | ')).join('; ')}.`;
const world=run=>{
 const nav=new Navigation(read(join(root,'outputs/fire_episode_v1/navigation.json')));
 if(run.schema==='fire-episode-candidates-v1')return new CandidateEpisode(nav,run.candidateGeometry,run.config,run.seed,run.runId);
 const Engine=run.schema==='fire-episode-v3-thermal-prototype'?ThermalEpisode:Episode;
 return new Engine(nav,run.config,run.seed,run.runId);
};

// Post-hoc reference only. The gateway receives the separately constructed image request.
function reference(run,target,groups){
 const e=world(run);
 let commandIndex=0;
 const frames=groups.map(group=>{
  const tick=group[0].tick;
  while(e.tick<tick){
   while(run.commands[commandIndex]?.tick===e.tick)e.command(run.commands[commandIndex++].action);
   if(e.done)throw Error('reference replay ended before the sample');
   e.step();
  }
  const f=e.fields(),thermal=group[2].cues?.[target];
  const visible=group.slice(0,2).some(p=>p.valid&&p.cues?.[target]?.visible);
  return {tick,thermalVisible:group[2].valid&&Boolean(thermal?.visible),surfaceHeat:target==='tv'?f.heat:f.stoveHeat,
   apparentAbnormal:target==='tv'?f.flame>.05||f.smoke>.35:f.stoveFlame>.05,rgbTargetVisible:visible};
 });
 const last=frames.at(-1),first=frames[0],delta=last.surfaceHeat-first.surfaceHeat;
 return {labels:{rgbTargetVisible:last.rgbTargetVisible?'yes':'no',rgbAbnormal:last.apparentAbnormal?'yes':'no',
  thermal:!last.thermalVisible?'occluded-or-unjudgeable':last.surfaceHeat<.18?'cold':last.surfaceHeat<.5?'medium':'high',
  trend:frames.length<2||!first.thermalVisible||!last.thermalVisible?'unjudgeable':Math.abs(delta)<.04?'stable':delta>0?'rising':'falling'},frames};
}
function packetFromFile(dir,p){
 if(!p.valid)return {...p,image:null};
 if(basename(p.image.file)!==p.image.file)throw Error('invalid saved image path');
 const bytes=readFileSync(join(dir,p.image.file));
 if(hash(bytes)!==p.image.sha256)throw Error('saved image digest mismatch');
 return {...p,image:'data:image/png;base64,'+bytes.toString('base64')};
}
function pack(dir,tick,target,groups){
 const clean=packets=>sanitizeInput({packets:packets.map(p=>packetFromFile(dir,p)),history:[],
  proprioception:{tick,simTime:tick*.05,robot:[0,0],heading:0,resources:0,busy:false,done:false}}).packets
  .map(({sensorId,tick,simTime,valid,image})=>({sensorId,tick,simTime,valid,image}));
 return {protocol:'fire-perception-probe-v1',target,packets:clean(groups.at(-1)),
  recentViews:groups.slice(0,-1).map(packets=>({tick:packets[0].tick,packets:clean(packets)}))};
}

class ProbeGateway extends CandidateGateway{
 cleanInput(input){return input;}
 parseAction(body){
  const choice=body.choices?.[0];
  if(choice?.finish_reason!=='stop'||choice.message?.refusal)throw Error('incomplete or refused perception response');
  const answer=JSON.parse(choice.message.content);
  if(!answer||Object.keys(answer).length!==Object.keys(fields).length||
   Object.entries(fields).some(([key,values])=>!values.includes(answer[key])))throw Error('invalid perception response schema');
  return answer;
 }
}

async function main(){
 const {values}=parseArgs({options:{inspect:{type:'boolean'},real:{type:'boolean'},samples:{type:'string'}}});
 if(Boolean(values.inspect)===Boolean(values.real))throw Error('Use exactly one of --inspect or --real');
 const mode=values.real?'real':'inspect';
 const selected=values.samples?.split(',')??samples.map(row=>row[0]);
 if(new Set(selected).size!==selected.length||selected.some(name=>!samples.some(row=>row[0]===name)))throw Error('unknown or repeated perception sample');
 if(values.real)requireCredential();
 mkdirSync(output,{recursive:true});
 const diagnosis=diagnose(),keys=Object.keys(diagnosis[0].categories);
 write(join(output,'failure-diagnosis.json'),diagnosis);
 const counts=rows=>keys.map(key=>rows.filter(r=>r.categories[key]).length);
 const table=['| 回合范围 | 真实回合 | '+keys.join(' | ')+' |',
  '|---|---:|'+keys.map(()=>'---:').join('|')+'|',
  ...[['全部',diagnosis],['动态候选',diagnosis.filter(r=>r.environment==='dynamic-continuous')],
   ['12 月 1 日动态候选',diagnosis.filter(r=>r.run.startsWith('2026-12-01')&&r.environment==='dynamic-continuous')]]
   .map(([label,rows])=>'| '+[label,rows.length,...counts(rows)].join(' | ')+' |')];
 const config=modelConfig(),gateway=new ProbeGateway({config,prompt,traceDirectory:join(output,'traces')});
 const results=[];
 for(const [name,dir,target,ticks] of samples.filter(row=>selected.includes(row[0]))){
  const run=read(join(dir,'episode.json'));
  const groups=ticks.map(tick=>run.observations.filter(p=>p.tick===tick).slice(-3));
  const input=pack(dir,ticks.at(-1),target,groups);
  const inspection=gateway.inspectRequest(input,requestBody(input,config,prompt));
  const expected=reference(run,target,groups);
  const reply=values.real?await gateway.decide(input):null;
  if(reply&&reply.inspection.requestSha256!==inspection.requestSha256)throw Error('probe request mismatch');
  results.push({name,source:relative(root,dir),ticks,expected,inspection,
   reply:reply?{callId:reply.callId,ok:reply.ok,answer:reply.action,error:reply.error,usage:reply.usage,latencyMs:reply.latencyMs}:null});
  write(join(output,'samples.json'),results);
  console.log(name,reply?.action??reply?.error??inspection.attachments.length);
 }
 const metrics=Object.keys(fields).map(key=>({field:key,correct:results.filter(r=>r.reply?.answer?.[key]===r.expected.labels[key]).length,
  answered:results.filter(r=>r.reply?.ok).length,total:results.length}));
 write(join(output,'metrics.json'),{mode,providerCalls:gateway.calls,metrics});
 const verdict=['| 字段 | 正确 | 有效回复 | 样本 | 准确率 |','|---|---:|---:|---:|---:|',
  ...metrics.map(m=>`| ${m.field} | ${m.answered?m.correct:'—'} | ${m.answered} | ${m.total} | ${m.answered?(100*m.correct/m.answered).toFixed(1)+'%':'—'} |`),
  '', '| 样本 | 参考 | 模型 |','|---|---|---|',
  ...results.map(r=>`| ${r.name} | ${Object.values(r.expected.labels).join(' / ')} | ${r.reply?.answer?Object.keys(fields).map(k=>r.reply.answer[k]).join(' / '):r.reply?.error??'—'} |`)];
 writeFileSync(join(output,'report.md'),['# 失败归因与感知探针','',...table,'',
  '失败类别可以重叠。连续移动定义为至少三次连续移动提议。归因表统计涉及的回合数，JSON 记录每局的次数。','',
  '感知参考由模拟器事后逐 tick 重演与传感器的渲染可见性标记生成。RGB 参考使用仿真烟火强度阈值，并非人工图像标注。样本共享部分场景和渲染资产。','',...verdict,''].join('\n'));
 console.log(output);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
