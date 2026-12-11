import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {ModelGateway,hash} from './model-gateway.mjs';
import {CandidateGateway} from './candidate-gateway.mjs';
import {VisualGateway} from './visual-gateway.mjs';
import {VisualGeometry} from './visual-geometry.mjs';
import {replayVisual} from './visual-episode.mjs';
import {replayCandidates} from './candidate-episode.mjs';
import {Navigation,replay} from './episode-v2.mjs';
import {compareReplayState} from './thermal-lab-server.mjs';
import {replayThermal} from './episode-v3-thermal.mjs';
import {LocalVisionWorker} from './local-perception.mjs';
import {LocalPolicyWorker,ALL_POLICY_VARIANTS} from './local-policy.mjs';
import {NavCommanderGateway} from './nav-commander-gateway.mjs';
import {RuaAgentGateway} from './rua-agent-gateway.mjs';
import {replayNav} from './nav-episode.mjs';
import {COMMANDER_LIMIT,CommanderGateway} from './commander-gateway.mjs';
import {extendOodGeometry,getOodCase,OOD_CASES,OodEpisode} from './ood-suite.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'tools/fire-episode');
const out=path.join(root,'outputs/fire_app_demo');
const sourceNames=['candidate-planner.mjs','candidate-episode.mjs','candidate-protocol.mjs','candidate-policy.mjs','candidate-gateway.mjs','candidate-prompt.txt','candidate-atomic-prompt.txt','candidate-executor.mjs','survey-executor.mjs','prepare_candidates.py','demo-viewer.mjs','demo-orbit.mjs','demo.html','demo.css','demo-plugin.mjs','episode-v1.mjs','episode-v2.mjs',
  'episode-v3-thermal.mjs','protocol.mjs','suite.mjs','suite-manifest.json','policy-v2.mjs','observer.mjs','observer.css',
  'volume.mjs','stove-anomaly.mjs','model-gateway.mjs','model-prompt.txt','model-config.json'];
sourceNames.unshift('local-policy.mjs','local-policy-protocol.mjs','local-policy-worker.py','policy-training/features.mjs','policy-training/feature-schema.json','policy-training/public-demonstrator.mjs','local-task-runtime.mjs','visual-geometry.mjs','visual-episode.mjs','visual-protocol.mjs','visual-gateway.mjs','visual-prompt.txt','prepare_visual_geometry.py',
  'demo-model.json','local-perception.mjs','local-vision-worker.py','perception-adapter.mjs',
  'policy-training/gc-features.mjs','policy-training/gc-schema.json');
sourceNames.push('commander-prompt.txt','commander-gateway.mjs','ood-suite.mjs','demo-providers.json','rgb-sentinel.mjs');
sourceNames.push('online-mapper.mjs','nav-episode.mjs','nav-explorer.mjs','nav-commander-gateway.mjs','nav-commander-prompt.txt','nav-commander-compact-prompt.txt','cinematic-director.mjs','rua-agent-gateway.mjs','rua-agent-loop.mjs','rua-agent-prompt.txt');
sourceNames.push('nav02-render.mjs','nav02-state.mjs');
sourceNames.push('spray-volume.mjs','extinguisher-rig.mjs','showcase-volume-contract.mjs','showcase/demo-layout.json','gas-volume.mjs');
let depthGeometryCache;
function loadDepthGeometry(){
 if(!depthGeometryCache){const bytes=fs.readFileSync(path.join(out,'visual-geometry.bin')),meta=JSON.parse(fs.readFileSync(path.join(out,'visual-geometry.json')));if(hash(bytes)!==meta.sha256)throw Error('visual geometry checksum mismatch');depthGeometryCache=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),meta);}
 return depthGeometryCache;
}
function assets(){
  const map=new Map([['/fire-demo-data/candidate-geometry.json',path.join(out,'candidate-geometry.json')],['/fire-demo-data/navigation.json',path.join(root,'outputs/fire_episode_v1/navigation.json')],
    ['/fire-demo-apartment/Qiju80_Flat_v04.glb',path.join(root,'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb')]]);
  const volume=path.join(root,'outputs/fire_episode_v1/volume'),volumeMeta=path.join(volume,'metadata.json');
  if(fs.existsSync(volumeMeta)){
    const meta=JSON.parse(fs.readFileSync(volumeMeta,'utf8'));
    for(const name of ['metadata.json',...meta.frames.map(f=>f.file)]){
      if(path.basename(name)!==name)throw Error('unsafe volume asset');map.set('/fire-demo-data/volume/'+name,path.join(volume,name));
    }
  }
  for(const name of ['visual-geometry.bin','visual-geometry.json'])map.set('/fire-demo-data/'+name,path.join(out,name));
  // Explicit metadata allowlist; never expose arbitrary files beneath outputs/.
  for(const kind of ['fire_volume','spray_volume']){
    const directory=path.join(root,'outputs/fire_demo_showcase',kind),metadata=path.join(directory,'metadata.json');
    if(!fs.existsSync(metadata))continue;
    const data=JSON.parse(fs.readFileSync(metadata,'utf8'));
    for(const name of ['metadata.json',...data.frames.map(frame=>frame.file)]){
      if(path.basename(name)!==name||! /^(metadata\.json|frame_\d{3}\.bin)$/.test(name))throw Error('unsafe showcase asset');
      map.set('/fire-showcase-data/'+kind+'/'+name,path.join(directory,name));
    }
  }
  const apartment=path.join(root,'outputs/fire_demo_showcase/scenes/modern_apartment');
  const manifest=path.join(apartment,'fire_volume/metadata.json');
  const apartmentFrames=fs.existsSync(manifest)?JSON.parse(fs.readFileSync(manifest,'utf8')).frames.map(({file})=>{
   if(!/^frame_\d{3}\.bin$/.test(file))throw Error('unsafe apartment volume frame');
   return 'fire_volume/'+file;
  }):[];
  for(const name of ['modern_apartment_render.glb','depth.bin','depth.json','surface/metadata.json','surface/char-ember.bin','fire_volume/metadata.json',
   ...apartmentFrames]){
   map.set('/nav02-assets/'+name,path.join(apartment,name));
  }
  const equipment=path.join(root,'outputs/fire_demo_showcase/equipment');
  for(const name of ['go2_fire_payload.glb','go2_fire_payload.json']){
   const file=path.join(equipment,name);if(fs.existsSync(file))map.set('/fire-showcase-equipment/'+name,file);
  }
  return map;
}
export function demoMiddleware({gateway:providedGateway,candidateGateway:providedCandidateGateway,visualGateway:providedVisualGateway,localVision:providedLocalVision,localPolicy:providedLocalPolicy,comparison,offline=process.env.FIRE_DEMO_OFFLINE==='1'}={}) {
  const providerTable=JSON.parse(fs.readFileSync(path.join(dir,'demo-providers.json'),'utf8'));
  const providerPath=path.join(out,'stage3c_qwen_sentinel','provider-selection.json');
  const savedProvider=fs.existsSync(providerPath)?JSON.parse(fs.readFileSync(providerPath,'utf8')).preset:'gpt-6.1-sol';
  if(!Object.hasOwn(providerTable,savedProvider))throw Error('invalid saved provider');
  const config={...JSON.parse(fs.readFileSync(path.join(dir,'model-config.json'),'utf8')),
    ...JSON.parse(fs.readFileSync(path.join(dir,'demo-model.json'),'utf8')),...providerTable[savedProvider]};
  const gateway=providedGateway??new ModelGateway({config:{...config,maxCallsPerServerSession:90},traceDirectory:path.join(out,'model_calls')});
  let nav,geometry,candidateGateway;
  function loadLegacyMap(){
   if(nav)return;
   nav=new Navigation(JSON.parse(fs.readFileSync(path.join(root,'outputs/fire_episode_v1/navigation.json'),'utf8')));
   geometry=JSON.parse(fs.readFileSync(path.join(out,'candidate-geometry.json'),'utf8'));
   candidateGateway=providedCandidateGateway??new CandidateGateway({nav,geometry,config:{...config,maxCallsPerServerSession:90},traceDirectory:path.join(out,'candidate_model_calls')});
  }
  const navigationGateways=new Map();
  const visualGateway=providedVisualGateway??new VisualGateway({config:{...config,maxCallsPerServerSession:90},traceDirectory:path.join(out,'visual_model_calls')});
  const localVision=providedLocalVision??new LocalVisionWorker();
  const localPolicy=providedLocalPolicy??new LocalPolicyWorker();
  const files=assets();
  const comparisonGateways=new Map();
  const commanderGateways=new Map(),oodGateways=new Map(),oodGeometry=new Map(),ruaGateways=new Map();
  function geometryFor(caseId){
    if(!OOD_CASES.includes(caseId))return geometry;
    if(!oodGeometry.has(caseId)){
      const {config}=getOodCase(caseId);
      oodGeometry.set(caseId,extendOodGeometry(geometry,config,config.ood.extraTarget?loadDepthGeometry():null));
    }
    return oodGeometry.get(caseId);
  }
  function createCandidateGateway(caseId,options={}){
    const customPrompt=OOD_CASES.includes(caseId)?candidateGateway.prompt
      .replaceAll('"tv|stove"','"<mapped target ID>"').replace('["tv","stove"]','["<mapped target ID>"]')+
      '\nUse current mapped IDs for any additional objects. Steady thermal brightness can be normal appliance heat. If RGB shows no abnormal flame or smoke, use the public normal verification rule and do not suppress.':undefined;
    return new CandidateGateway({nav,geometry:geometryFor(caseId),...options,...(customPrompt?{prompt:customPrompt}:{})});
  }
  function comparisonGateway(run){
    if(!comparison.runs.includes(run))throw Error('invalid comparison run');
    if(!comparisonGateways.has(run))comparisonGateways.set(run,createCandidateGateway(run.split('-')[0],{
      config:{...config,...providerTable[comparison.modelPreset??savedProvider],
       maxCallsPerServerSession:comparison.maxCallsByRun?.[run]??comparison.maxCalls,
       maxCallsPerEpisode:comparison.maxCallsByRun?.[run]??comparison.maxCalls},
      traceDirectory:path.join(comparison.directory,'calls',run)}));
    return comparisonGateways.get(run);
  }
  const handler=async(req,res,next)=>{
    const pathname=(req.url??'').split('?')[0];
    try{
      if(files.has(pathname)){
        const file=files.get(pathname);res.setHeader('Content-Length',fs.statSync(file).size);
        res.setHeader('Content-Type',file.endsWith('.json')?'application/json':'application/octet-stream');fs.createReadStream(file).pipe(res);return;
      }
      if(!pathname.startsWith('/fire-demo-api/'))return next();
      const host=req.headers.host,allowed=['localhost:5173','127.0.0.1:5173','localhost:4173','127.0.0.1:4173'];
      if(comparison?.port)allowed.push('127.0.0.1:'+comparison.port);
      if(!allowed.includes(host)||req.headers.origin&&req.headers.origin!==`http://${host}`){res.writeHead(403);res.end('same local origin required');return;}
      const send=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
      const params=new URL(req.url,'http://localhost').searchParams,run=params.get('run');
      const caseId=run?.split('-')[0]??params.get('case');
      if(run&&comparison&&!comparison.runs.includes(run))throw Error('invalid comparison run');
      const localRun=Boolean(run&&comparison?.localRuns?.includes(run));
      const hybridRun=Boolean(run&&comparison?.hybridRuns?.includes(run));
      const commanderRun=Boolean(run&&comparison?.policyByRun?.[run]==='MLLM_GC');
      const nav01=['NAV01','NAV02'].includes(caseId);
      const navArchive=caseId==='NAV02'?'scenes/modern_apartment':'nav01';
      const legacyEndpoint=['model-inspect','model-decide','model-info','commander-decide','save-run','policy-training-save','policy-training-plan','policy-training-status'].includes(pathname.split('/').at(-1));
      if(!nav01&&(run||legacyEndpoint||OOD_CASES.includes(caseId)))loadLegacyMap();
      const runGateway=comparison&&run&&!localRun&&!commanderRun?comparisonGateway(run):null;
      const comparisonGroup=hybridRun||run?.endsWith('-C')?'C':run?.at(-1);
      if(pathname==='/fire-demo-api/comparison-scope'&&req.method==='GET')
        return send({reserved:comparison?.split==='reserved'&&comparison.runs.includes(run)});
      // Read the demo-only model override per request so changing it applies without restarting Vite.
      const providerPath=path.join(out,'stage3c_qwen_sentinel','provider-selection.json');
      const preset=params.get('modelPreset')??(fs.existsSync(providerPath)?JSON.parse(fs.readFileSync(providerPath,'utf8')).preset:'gpt-6.1-sol');
      if(!Object.hasOwn(providerTable,preset))throw Error('invalid provider preset');
      const activeConfig={...JSON.parse(fs.readFileSync(path.join(dir,'model-config.json'),'utf8')),
        ...JSON.parse(fs.readFileSync(path.join(dir,'demo-model.json'),'utf8')),...providerTable[preset]};
      for(const modelGateway of [gateway,candidateGateway,visualGateway])if(modelGateway?.config){
        for(const key of Object.keys(modelGateway.config))if(!Object.hasOwn(activeConfig,key))delete modelGateway.config[key];
        Object.assign(modelGateway.config,activeConfig);
        if('configSha256'in modelGateway)modelGateway.configSha256=hash(JSON.stringify(modelGateway.config));
      }
      const activeCredentialProvider=activeConfig.credentialProvider??'default';
      let oodGateway;
      if(OOD_CASES.includes(caseId)&&!comparison){
        const oodKey=`${caseId}:${preset}`;
        if(!oodGateways.has(oodKey))oodGateways.set(oodKey,createCandidateGateway(caseId,{
          config:{...activeConfig,maxCallsPerServerSession:90},traceDirectory:path.join(out,'stage3b_ood','interactive-calls','cloud'),
        }));
        oodGateway=oodGateways.get(oodKey);
      }
      if(pathname==='/fire-demo-api/provider-info'&&req.method==='GET')
        return send({preset,model:activeConfig.model,baseUrl:activeConfig.baseUrl,credentialProvider:activeCredentialProvider});
      if(pathname==='/fire-demo-api/local-perception-info'&&req.method==='GET')return send(localVision.info());
      if(pathname==='/fire-demo-api/local-policy-info'&&req.method==='GET')return send({variants:ALL_POLICY_VARIANTS.map(variant=>localPolicy.info(variant))});
      const batch=params.get('batch');
      const trainingRoot=()=>{if(!offline||!/^[a-z0-9][a-z0-9-]{0,59}$/.test(batch??''))throw Error('offline collection batch required');return path.join(out,'policy_training',batch);};
      if(pathname==='/fire-demo-api/policy-training-plan'&&req.method==='GET'){
        return send(JSON.parse(fs.readFileSync(path.join(trainingRoot(),'episode-plan.json'),'utf8')));
      }
      if(pathname==='/fire-demo-api/policy-training-status'&&req.method==='GET'){
        const directory=path.join(trainingRoot(),'episodes');
        return send({episodeIds:fs.existsSync(directory)?fs.readdirSync(directory).filter(name=>/^rnd-\d+\.json$/.test(name)).map(name=>name.slice(0,-5)):[]});
      }
      if(pathname==='/fire-demo-api/model-info'&&req.method==='GET'){const mode=params.get('navigation');return send((runGateway??(mode==='visual'?visualGateway:mode==='dynamic'?oodGateway??candidateGateway:gateway)).info(params.get('group')));}
      if(req.method!=='POST'){res.writeHead(405);res.end();return;}
      if(!req.headers['content-type']?.startsWith('application/json'))throw Error('JSON required');
      const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>96*1024*1024)throw Error('payload too large');chunks.push(c);}
      const body=JSON.parse(Buffer.concat(chunks));
      if(pathname==='/fire-demo-api/provider-select'){
        if(run||comparison)throw Error('provider cannot change during a comparison');
        if(!Object.hasOwn(providerTable,body?.preset))throw Error('invalid provider preset');
        fs.mkdirSync(path.dirname(providerPath),{recursive:true});
        fs.writeFileSync(providerPath,JSON.stringify({preset:body.preset})+'\n');
        return send({preset:body.preset,model:providerTable[body.preset].model});
      }
      if(pathname==='/fire-demo-api/nav-decide'){
        if(!nav01||offline||comparison)throw Error('navigation commander unavailable');
        if(!navigationGateways.has(preset))navigationGateways.set(preset,new NavCommanderGateway({config:{...activeConfig,maxCallsPerServerSession:90},traceDirectory:path.join(root,'outputs/fire_demo_showcase',navArchive,'calls')}));
        return send(await navigationGateways.get(preset).decide(body));
      }
      if(pathname==='/fire-demo-api/rua-decide'){
        if(!nav01||offline||comparison)throw Error('RUA agent unavailable');
        if(!ruaGateways.has(navArchive+preset))ruaGateways.set(navArchive+preset,new RuaAgentGateway({allowRecovery:caseId==='NAV02',config:{...activeConfig,maxCallsPerServerSession:180},traceDirectory:path.join(root,'outputs/fire_demo_showcase',navArchive,'calls')}));
        return send(await ruaGateways.get(navArchive+preset).decide(body));
      }
      if(pathname==='/fire-demo-api/commander-decide'){
        if(offline||comparison&&(!commanderRun||!comparison.real))throw Error('commander calls disabled');
        const id=run??`${caseId??'interactive'}:${preset}`;
        if(!commanderGateways.has(id))commanderGateways.set(id,new CommanderGateway({
          nav,geometry:geometryFor(caseId),
          config:{...activeConfig,...providerTable[comparison?.modelPreset??preset],
           maxCallsPerEpisode:COMMANDER_LIMIT,maxCallsPerServerSession:run?COMMANDER_LIMIT:90},
          traceDirectory:run?path.join(comparison.directory,'calls',run):path.join(out,'stage3b_ood','interactive-calls','commander'),
        }));
        return send(await commanderGateways.get(id).decide(body));
      }
      if(pathname==='/fire-demo-api/local-perception'){
        if(!body||typeof body!=='object'||!['fixed-rgb','robot-rgb'].includes(body.sensorId)||
          typeof body.episodeId!=='string'||body.episodeId.length>160||typeof body.observationId!=='string'||body.observationId.length>200||
          !Number.isInteger(body.captureTick)||body.captureTick<0||!Number.isFinite(body.simTime)||
          typeof body.image!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(body.image))throw Error('invalid local RGB observation');
        const result=await localVision.infer(body.image);
        return send({episodeId:body.episodeId,observationId:body.observationId,captureTick:body.captureTick,simTime:body.simTime,
          sensorId:body.sensorId,source:'actual-local-model-inference',...result});
      }
      if(pathname==='/fire-demo-api/local-policy-decide'){
        if(!body||!ALL_POLICY_VARIANTS.includes(body.variant)||!Array.isArray(body.sequence)||!body.sequence.length||body.sequence.length>256||body.sequence.some(row=>!Array.isArray(row)||row.length>512||row.some(x=>!Number.isFinite(x))))throw Error('invalid local policy request');
        return send(await localPolicy.infer(body.variant,body.sequence));
      }
      if(pathname==='/fire-demo-api/policy-training-save'){
        if(!body||!/^rnd-\d+$/.test(body.episodeId??'')||!['train','val'].includes(body.split)||body.complete!==true||
         body.replayError!==0||body.trace?.runId!==body.episodeId||!Array.isArray(body.decisions)||body.decisions.length>48)throw Error('invalid archived trajectory');
        const directory=path.join(trainingRoot(),'episodes');
        fs.mkdirSync(directory,{recursive:true});
        const destination=path.join(directory,body.episodeId+'.json');
        if(!fs.existsSync(destination)){
         const temp=destination+'.partial';
         fs.writeFileSync(temp,JSON.stringify(body)+'\n');
         fs.renameSync(temp,destination);
        }
        return send({episodeId:body.episodeId});
      }
      if(runGateway&&['/fire-demo-api/model-inspect','/fire-demo-api/model-decide'].includes(pathname)&&
       (body.protocol!=='fire-policy-candidates-v1'||body.experimentGroup!==comparisonGroup))throw Error('comparison group mismatch');
      const activeGateway=runGateway??(body.protocol==='fire-policy-visual-v1'?visualGateway:body.protocol==='fire-policy-candidates-v1'?oodGateway??candidateGateway:gateway);
      if(pathname==='/fire-demo-api/model-inspect')return send(activeGateway.inspect(body));
      if(pathname==='/fire-demo-api/model-decide'){
        if(offline||comparison&&(!runGateway||!comparison.real))throw Error('model calls disabled for this comparison');
        return send(await activeGateway.decide(body));
      }
      if(pathname==='/fire-demo-api/save-run'){
        if(body.demoVersion!=='fire-app-demo-v1'||!['fire-episode-v2','fire-episode-v3-thermal-prototype','fire-episode-candidates-v1','fire-episode-visual-v1'].includes(body.schema))throw Error('invalid demo log');
        const ood=OOD_CASES.includes(body.suite?.caseId)||nav01;
        if(ood!==Boolean(body.config?.ood)||ood&&body.suite.caseId!==caseId)throw Error('OOD archive scope mismatch');
        if(ood){
          const expected=getOodCase(caseId);
          if(body.schema!=='fire-episode-candidates-v1'||body.seed!==expected.seed||
           Object.entries(expected.config).some(([key,value])=>JSON.stringify(body.config[key])!==JSON.stringify(value)))
            throw Error('OOD environment mismatch');
        }
        const restored=nav01?replayNav(body):body.schema==='fire-episode-visual-v1'?replayVisual(body,nav,geometry,loadDepthGeometry()):body.schema==='fire-episode-candidates-v1'?
          replayCandidates(body,nav,geometryFor(ood?caseId:null),ood?OodEpisode:undefined):(body.schema==='fire-episode-v2'?replay:replayThermal)(body,nav);
        body.replayComparison=compareReplayState(restored.state(),body.final);
        const expectedPolicy=comparison?.policyByRun?.[run]??(hybridRun?'H_hybrid':localRun?run.slice(4).split('-')[0]:run?.at(-1));
        const savedExperimentGroup=body.modelRun?.experimentGroup;
        const cloudPolicyRecord=run?.endsWith('-C')&&savedExperimentGroup==='cloud';
        if(comparison&&((!runGateway&&!localRun&&!commanderRun)||body.modelRun?.comparisonRun!==run||
          savedExperimentGroup!==expectedPolicy&&!cloudPolicyRecord))throw Error('comparison save mismatch');
        if(localRun&&(body.modelRun?.cloudCallCount!==0||body.modelRun?.calls.some(c=>!c.local&&!c.error||c.local?.upgraded)))throw Error('unexpected remote inference in local comparison');
        const runDir=runGateway||localRun||commanderRun?path.join(comparison.directory,'runs',run):path.join(nav01?path.join(root,'outputs/fire_demo_showcase',navArchive,'runs'):caseId==='DEMO01'?path.join(root,'outputs/fire_demo_showcase/runs'):path.join(out,ood?'stage3b_ood/interactive-runs':'runs'),new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8));
        fs.mkdirSync(runDir,{recursive:!runGateway&&!localRun&&!commanderRun});fs.mkdirSync(path.join(runDir,'source'),{recursive:true});
        body.implementation={};for(const name of sourceNames){const bytes=fs.readFileSync(path.join(dir,name)),target=path.join(runDir,'source',name);body.implementation[name]=hash(bytes);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);}
        for(let i=0;i<body.observations.length;i++){
          const p=body.observations[i];if(!p.valid)continue;
          if(typeof p.image!=='string'||!p.image.startsWith('data:image/png;base64,'))throw Error('inline PNG required');
          const bytes=Buffer.from(p.image.slice(22),'base64'),file=`sensor-${String(i).padStart(3,'0')}.png`;fs.writeFileSync(path.join(runDir,file),bytes);p.image={file,sha256:hash(bytes),bytes:bytes.length};
        }
        body.scope='Interactive application demo; separate from frozen V2 benchmark. Spectator images never enter policy input.';
        if(caseId==='NAV02'&&body.presentation){
          for(const key of ['fire_spread','corridor_nav','suppress_hero','after_char']){
            const still=body.presentation.stills?.[key];
            if(!still)continue;
            if(!Number.isInteger(still.tick)||typeof still.image!=='string'||!still.image.startsWith('data:image/png;base64,'))throw Error('invalid spectator still');
            const file='nav02_'+key+'.png',bytes=Buffer.from(still.image.slice(22),'base64');
            fs.writeFileSync(path.join(runDir,file),bytes);
            body.presentation.stills[key]={tick:still.tick,file,sha256:hash(bytes)};
          }
        }
        fs.writeFileSync(path.join(runDir,'episode.json'),JSON.stringify(body,null,2));return send({path:runDir,observations:body.observations.length});
      }
      res.writeHead(404);res.end();
    }catch(e){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}
  };
  handler.close=()=>{localVision.close();localPolicy.close();};
  return handler;
}
export function fireDemoPlugin(options){
  let buildOut;
  return {name:'fire-episode-app-demo',configResolved(config){if(config.command==='build')buildOut=config.build.outDir;},
    configureServer(server){const middleware=demoMiddleware(options);server.middlewares.use(middleware);server.httpServer?.once('close',()=>middleware.close());},
    configurePreviewServer(server){const middleware=demoMiddleware();server.middlewares.use(middleware);server.httpServer?.once('close',()=>middleware.close());},
    closeBundle(){if(!buildOut)return;for(const [url,source]of assets()){if(!fs.existsSync(source))continue;const target=path.resolve(root,buildOut,url.slice(1));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);}}};
}
