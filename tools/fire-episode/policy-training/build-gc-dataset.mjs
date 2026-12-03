
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Navigation} from '../episode-v2.mjs';
import {CandidateEpisode} from '../candidate-episode.mjs';
import {CASES} from '../suite.mjs';
import {configFingerprint} from './sampler.mjs';
import {extractGoalConditionedFeatures,extractGcYoloFeatures,gcActionIndex,gcLegalMask} from './gc-features.mjs';

const root = fileURLToPath(new URL('../../../',import.meta.url));
const output = path.join(root,'outputs/fire_app_demo/policy_training');
const [archive=path.join(output,'step2a-v2'),approval=path.join(output,'step2a-v3/dataset'),
 destination=path.join(output,'gc_stage3a/dataset')] = process.argv.slice(2);
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const splitNames = ['train','val'];
const scopes = {all:['tv','stove'],tv_only:['tv'],stove_only:['stove']};
const scenarioTargets = {tv:'tv','tv-benign':'tv',stove:'stove','stove-abnormal':'stove'};
const planFile = path.join(archive,'episode-plan.json');
const plan = read(planFile);
const approved = read(path.join(approval,'manifest.json'));
const frozenApproval = read(new URL('./checkpoints/dataset-manifest.json',import.meta.url));
if(!same(approved,frozenApproval) || approved.schema!=='fire-policy-public-dataset-v3' ||
 approved.episodeSplitOverlap!==0 || approved.forbiddenCaseOverlap!==0 || approved.replayMaxError!==0 ||
 approved.sourcePlanSha256!==sha(fs.readFileSync(planFile))) throw Error('unrecognized audited archive');
const schemaBytes = fs.readFileSync(new URL('./gc-schema.json',import.meta.url));
const nav = new Navigation(read(path.join(root,'outputs/fire_episode_v1/navigation.json')));
const geometry = read(path.join(root,'outputs/fire_app_demo/candidate-geometry.json'));

function recoverPublicScreens(trace) {
 // Historical observations predate the public screen fields. Use the same
 // catalog replay as the Stage 2 audit and read only its public geometry bit.
 const episode = new CandidateEpisode(nav,geometry,trace.config,trace.seed,trace.runId);
 const screens = new Map();
 for(const event of trace.events){
  if(!['command','decision-delay','observe','task-cancelled'].includes(event.type)) continue;
  while(episode.tick<event.tick && !episode.done) episode.step();
  if(episode.tick!==event.tick) throw Error('public catalog replay drift');
  if(event.type==='command') episode.command(event.action);
  else if(event.type==='decision-delay') episode.elapse(event.seconds);
  else if(event.type==='task-cancelled') episode.cancelPending(event.reason);
  else screens.set(event.tick,episode.candidates().screenPresent);
 }
 return screens;
}

const seenSeeds = new Set(CASES.map(row=>row.seed));
const seenConfigs = new Set(CASES.map(row=>configFingerprint(row.config)));
const archives = new Map();
const sourceHashes = {};
for(const spec of plan.episodes){
 const bytes = fs.readFileSync(path.join(archive,'episodes',spec.episodeId+'.json'));
 const row = JSON.parse(bytes);
 const config = configFingerprint(row.config);
 if(!/^rnd-\d{4}$/.test(row.episodeId) || row.episodeId!==spec.episodeId || row.seed!==spec.seed ||
  !splitNames.includes(row.split) || row.split!==spec.split || config!==configFingerprint(spec.config) ||
  archives.has(row.episodeId) || seenSeeds.has(row.seed) || seenConfigs.has(config) ||
  row.trace.candidateGeometrySha256!==geometry.sourceSha256 || row.trace.runId!==row.episodeId ||
  row.trace.seed!==row.seed || configFingerprint(row.trace.config)!==config ||
  !row.complete || row.replayError!==0) throw Error('invalid archived episode or split overlap: '+row.episodeId);
 archives.set(row.episodeId,row);
 seenSeeds.add(row.seed);
 seenConfigs.add(config);
 sourceHashes[row.episodeId] = sha(bytes);
}
if(sha(JSON.stringify(sourceHashes))!==approved.sourceArchivesSha256) throw Error('archive hash mismatch');

const allRows = {};
const seen = new Set();
let legacyDurationLabels = 0;
for(const split of splitNames){
 const bytes = fs.readFileSync(path.join(approval,split+'.jsonl'));
 if(sha(bytes)!==approved[split+'Sha256']) throw Error('approved decision file hash mismatch');
 const approvedRows = bytes.toString('utf8').trim().split('\n').map(JSON.parse);
 const byEpisode = Map.groupBy(approvedRows,row=>row.episodeId);
 if(byEpisode.size!==approved.episodeCounts[split]) throw Error('approved episode count mismatch');
 allRows[split] = [];
 for(const [id,rows] of byEpisode){
  const archiveRow = archives.get(id);
  if(!archiveRow || seen.has(id) || archiveRow.split!==split || rows.length!==archiveRow.decisions.length)
   throw Error('approved rows must contain whole independent episodes: '+id);
  seen.add(id);
  const goal = archiveRow.decisions[0].input.proprioception.cameraTarget;
  if(goal!==scenarioTargets[archiveRow.config.scenario] || !['tv','stove'].includes(goal))
   throw Error('archive public initial goal mismatch: '+id);
  const screens = recoverPublicScreens(archiveRow.trace);
  const referenceScreenPresent = screens.get(0);
  if(typeof referenceScreenPresent!=='boolean') throw Error('missing public reference screen');
  // Deduplicate frame records before calculating archived baseline-change deltas.
  const byTick = new Map();
  for(const decision of archiveRow.decisions) for(const frame of decision.input.publicFrames)
   byTick.set(frame.tick,structuredClone(frame));
  let previousWarm = null;
  for(const frame of [...byTick.values()].sort((a,b)=>a.tick-b.tick)){
   frame.screenPresent = screens.get(frame.tick) ?? null;
   frame.referenceScreenPresent = referenceScreenPresent;
   const warm = frame.rgb?.warmChangePixels;
   if(frame.rgb) frame.rgb = {...frame.rgb,
    warmChangeDelta:Number.isFinite(warm)&&Number.isFinite(previousWarm)?Math.abs(warm-previousWarm):null};
   if(Number.isFinite(warm)) previousWarm = warm;
  }
  let previous;
  for(const [step,approvedRow] of rows.entries()){
   const archived = archiveRow.decisions[step], input = archived.input;
   if(archived.step!==step || approvedRow.step!==step || approvedRow.actionIndex!==archived.actionIndex ||
    !same(approvedRow.yolo,extractGcYoloFeatures(archived.perception)) ||
    archived.perception.some(record=>record.captureTick!==archived.captureTick || record.episodeId!==id) ||
    byTick.get(archived.captureTick)?.tick!==archived.captureTick ||
    typeof screens.get(archived.captureTick)!=='boolean') throw Error('misaligned approved decision: '+id);
   input.map.candidates.screenPresent = screens.get(archived.captureTick);
   input.fixedRgbTarget = goal;
   input.referenceScreenPresent = referenceScreenPresent;
   input.publicFrames = input.publicFrames.map(frame=>byTick.get(frame.tick));
   const gcFeatures = extractGoalConditionedFeatures(input,goal,{previous:{vector:previous}});
   previous = gcFeatures;
   const gcLegal = gcLegalMask(input,goal);
   let gcLabel = gcActionIndex(archived.action,input,goal);
   // The archive rounded integral resource balances with a 1e-8 epsilon.
   // Preserve the skill label when only its bounded duration has changed.
   if(gcLabel===-1 && archived.action.type==='suppressAndVerify' && gcLegal[2]){
    const resources = input.proprioception.resources;
    if(archived.action.duration===Math.min(5,Math.floor(resources+1e-8)) &&
     archived.action.duration!==Math.min(5,Math.floor(resources)) &&
     archived.action.target===goal && archived.action.verifySeconds===10){
     gcLabel = 2;
     legacyDurationLabels++;
    }
   }
   if(gcLabel<0 || !gcLegal[gcLabel]) throw Error('approved action outside goal action space: '+id+' step '+step);
   allRows[split].push({episodeId:id,step,sourceTarget:goal,sourceScenario:archiveRow.config.scenario,
    features:gcFeatures,actionIndex:gcLabel,legal:gcLegal,yolo:approvedRow.yolo,supervised:approvedRow.supervised,
    ...(goal==='tv'?{fixedSlot:{features:approvedRow.features,actionIndex:approvedRow.actionIndex,legal:approvedRow.legal}}:{})});
  }
 }
}

for(const [scope,targets] of Object.entries(scopes)){
 const folder = path.join(destination,scope);
 const manifest = {schema:'fire-gc-dataset-v1',scope,featureSchemaSha256:sha(schemaBytes),
  sourceApprovalManifestSha256:sha(fs.readFileSync(path.join(approval,'manifest.json'))),
  sourcePlanSha256:approved.sourcePlanSha256,sourceArchivesSha256:approved.sourceArchivesSha256,
  forbiddenCaseOverlap:0,episodeSplitOverlap:0,archiveLegacyDurationLabels:legacyDurationLabels,counts:{}};
 fs.mkdirSync(folder,{recursive:true});
 for(const split of splitNames){
  const rows = allRows[split].filter(row=>targets.includes(row.sourceTarget));
  const episodes = [...new Map(rows.map(row=>[row.episodeId,row.sourceTarget])).values()];
  const byTarget = Object.fromEntries(['tv','stove'].map(target=>[target,{
   episodes:episodes.filter(goal=>goal===target).length,decisions:rows.filter(row=>row.sourceTarget===target).length,
  }]));
  if(targets.some(target=>byTarget[target].episodes===0) ||
   Object.keys(byTarget).some(target=>!targets.includes(target) && byTarget[target].decisions!==0))
   throw Error('source target split failed: '+scope+' '+split);
  manifest.counts[split] = {episodes:episodes.length,decisions:rows.length,byTarget};
  const data = rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
  fs.writeFileSync(path.join(folder,split+'.jsonl'),data);
  manifest[split+'Sha256'] = sha(data);
 }
 fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 console.log(scope,JSON.stringify(manifest.counts));
}
