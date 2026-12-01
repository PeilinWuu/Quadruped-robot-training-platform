import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {ContextSession} from './context-session.mjs';
import {hash} from './model-gateway.mjs';
import {Episode,Navigation,replay} from './episode-v2.mjs';
import {ThermalEpisode,replayThermal} from './episode-v3-thermal.mjs';
import {CONDITIONS,ENGINES,SCRIPT,LAB_VERSION} from './thermal-lab-plan.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const toolDir=path.join(root,'tools/fire-episode');
export const labRoot=path.join(root,'outputs/fire_episode_v3/thermal-render');
const sourceNames=['thermal-lab-plan.mjs','thermal-lab-server.mjs','thermal-lab.mjs','thermal-lab.html',
  'thermal-lab.css','vite.thermal.config.mjs','context-session.mjs','observation-memory.mjs','task-ledger.mjs',
  'protocol-v3.mjs','protocol.mjs','episode-v1.mjs','episode-v2.mjs','episode-v3-thermal.mjs',
  'volume.mjs','stove-anomaly.mjs','model-gateway.mjs','model-config.json','model-prompt-v3-preview.txt'];
const assetNames=['outputs/fire_episode_v1/navigation.json','outputs/fire_episode_v1/volume/metadata.json',
  'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb','outputs/home_flat_model_v04/flame-volume.mjs',
  'src/features/gaussian-viewer/robot/Go2MeshRig.ts','src/features/gaussian-viewer/robot/Go2VisualAssetCache.ts',
  'src/features/gaussian-viewer/robot/go2RigDefinition.ts'];
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const json=(res,data)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
export function compareReplayState(actual,expected,tolerance=1e-10) {
  let maxAbsoluteDifference=0;
  function walk(a,b,key='state') {
    if(typeof a==='number'&&typeof b==='number') {
      assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tolerance,`numeric replay mismatch: ${key}`);
      maxAbsoluteDifference=Math.max(maxAbsoluteDifference,Math.abs(a-b));return;
    }
    if(a&&b&&typeof a==='object'&&typeof b==='object') {
      assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),`replay shape: ${key}`);
      for(const k of Object.keys(a))walk(a[k],b[k],key+'.'+k);return;
    }
    assert.equal(a,b,`replay value: ${key}`);
  }
  walk(actual,expected);return {tolerance,maxAbsoluteDifference};
}

export function createLabMiddleware() {
  const nav=new Navigation(readJson(path.join(root,assetNames[0])));
  const config=readJson(path.join(toolDir,'model-config.json'));
  const prompt=fs.readFileSync(path.join(toolDir,'model-prompt-v3-preview.txt'),'utf8');
  const sources=Object.fromEntries(sourceNames.map(f=>[f,fs.readFileSync(path.join(toolDir,f))]));
  const assets=Object.fromEntries(assetNames.map(f=>[f,hash(fs.readFileSync(path.join(root,f)))]));
  const implementation=Object.fromEntries(Object.entries(sources).map(([f,b])=>[f,hash(b)]));
  const batches=new Map(),sessions=new Map();
  const unchanged=()=>{for(const [f,h]of Object.entries(implementation))assert.equal(hash(fs.readFileSync(path.join(toolDir,f))),h,'restart lab after editing source');};
  const routes=[['/episode-data/',path.join(root,'outputs/fire_episode_v1')],
    ['/apartment/',path.join(root,'outputs/home_flat_model_v04')],
    ['/robot-visuals/',path.join(root,'public/robot-visuals')],['/lab-artifacts/',labRoot]];
  return async(req,res,next)=>{
    try {
      const url=new URL(req.url,'http://127.0.0.1:8208');
      if(url.pathname.startsWith('/api/')) {
        assert.ok(['127.0.0.1:8208','localhost:8208'].includes(req.headers.host),'local host required');
        assert.ok(!req.headers.origin||['http://127.0.0.1:8208','http://localhost:8208'].includes(req.headers.origin),'local origin required');
        if(!url.pathname.startsWith('/api/lab/')){res.writeHead(404);res.end('No provider endpoint in this lab');return;}
        if(url.pathname==='/api/lab/catalog'&&req.method==='GET') {
          const records=fs.existsSync(labRoot)?fs.readdirSync(labRoot,{withFileTypes:true}).filter(d=>d.isDirectory()&&fs.existsSync(path.join(labRoot,d.name,'manifest.json'))).map(d=>{
            const m=readJson(path.join(labRoot,d.name,'manifest.json'));return {id:m.id,runs:m.runs.length};
          }).filter(m=>m.runs>0).sort((a,b)=>b.id.localeCompare(a.id)):[];
          return json(res,records);
        }
        assert.equal(req.method,'POST');
        assert.ok(req.headers['content-type']?.startsWith('application/json'),'JSON required');
        let size=0;const chunks=[];
        for await(const c of req){size+=c.length;assert.ok(size<=48*1024*1024,'payload too large');chunks.push(c);}
        const body=JSON.parse(Buffer.concat(chunks));
        unchanged();
        if(url.pathname==='/api/lab/batch') {
          const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
          const dir=path.join(labRoot,id);fs.mkdirSync(path.join(dir,'source'),{recursive:true});
          for(const [f,b]of Object.entries(sources))fs.writeFileSync(path.join(dir,'source',f),b);
          const manifest={schema:LAB_VERSION,id,createdAt:new Date().toISOString(),script:SCRIPT,conditions:CONDITIONS,
            engines:ENGINES,seed:17,implementation,assets,runs:[],providerCalls:0,trainingStarted:false,
            independentProcesses:0,scope:'Paired synthetic rendered probes on one shared room/cache. No policy evaluation.'};
          fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));batches.set(id,{dir,manifest});
          return json(res,{batchId:id});
        }
        const batch=batches.get(body.batchId);assert.ok(batch,'unknown batch');
        if(url.pathname==='/api/lab/session') {
          assert.ok(sessions.size<12,'active session capacity exceeded');
          const condition=CONDITIONS.find(c=>c.id===body.condition);assert.ok(condition&&ENGINES.includes(body.engine),'unknown condition/engine');
          assert.ok(!batch.manifest.runs.some(r=>r.condition===body.condition&&r.engine===body.engine),'pair already saved');
          const id=randomUUID(),session=new ContextSession(id,nav.data.sourceSha256);
          sessions.set(id,{session,batch,condition,engine:body.engine,contexts:[],inspections:[]});
          return json(res,{episodeId:id,mapVersion:nav.data.sourceSha256});
        }
        const entry=sessions.get(body.episodeId);assert.ok(entry&&entry.batch===batch,'unknown session');
        const {session}=entry;
        if(url.pathname==='/api/lab/capture') {
          const context=session.capture(body);
          const inspection=session.inspect(config,prompt);
          entry.contexts.push(context);entry.inspections.push(inspection);
          return json(res,{context,inspection});
        }
        if(url.pathname==='/api/lab/executed')return json(res,session.executed(body.fact));
        if(url.pathname==='/api/lab/save') {
          const log=body.log,Engine=entry.engine==='v2'?Episode:ThermalEpisode;
          assert.equal(log.runId,body.episodeId);
          const expected=new Engine(nav,{scenario:'tv',...entry.condition.config},17,log.runId);
          assert.deepEqual(log.config,expected.config,'wrong configuration');
          assert.equal(log.seed,17);assert.equal(log.observations.length,SCRIPT.length*3);
          const replayed=(entry.engine==='v2'?replay:replayThermal)(log,nav);
          const replayComparison=compareReplayState(replayed.state(),log.final);
          const audit=session.audit();assert.equal(audit.captures.length,SCRIPT.length);
          assert.equal(entry.contexts.length,SCRIPT.length);assert.equal(audit.executions.length,SCRIPT.length-1);
          const captureTicks=[0];
          for(const step of SCRIPT.slice(1)){expected.command(step.action);while(expected.pending)expected.step();captureTicks.push(expected.tick);}
          assert.deepEqual(log.commands,expected.commands,'script changed');
          const scriptComparison=compareReplayState(log.final,expected.state());
          assert.deepEqual(audit.captures.map(g=>g.captureTick),captureTicks,'capture schedule changed');
          assert.deepEqual(audit.executions.map(e=>e.result),expected.events.filter(e=>e.type==='action-result').map(({ok,reason,action,used})=>({ok,reason,action,...(used===undefined?{}:{used})})));
          // Compare registered original PNGs against the separately supplied privileged log.
          for(let i=0;i<log.observations.length;i++){
            const p=log.observations[i],ref=audit.captures[Math.floor(i/3)].packets[i%3];
            assert.equal(p.tick,ref.captureTick);assert.equal(p.sensorId,ref.sensorId);assert.equal(p.valid,ref.valid);
            assert.equal(p.valid?hash(Buffer.from(p.image.slice(22),'base64')):null,ref.sha256,'registered PNG mismatch');
          }
          const name=entry.condition.id+'-'+entry.engine,dir=path.join(batch.dir,name);fs.mkdirSync(dir,{recursive:false});
          for(let i=0;i<log.observations.length;i++){
            const p=log.observations[i];if(!p.valid)continue;
            const bytes=Buffer.from(p.image.slice(22),'base64'),file=`sensor-${String(i).padStart(3,'0')}.png`;
            fs.writeFileSync(path.join(dir,file),bytes);p.image={file,sha256:hash(bytes),bytes:bytes.length};
          }
          fs.writeFileSync(path.join(dir,'episode.json'),JSON.stringify(log,null,2));
          fs.writeFileSync(path.join(dir,'public-contexts.json'),JSON.stringify(entry.contexts,null,2));
          fs.writeFileSync(path.join(dir,'request-previews.json'),JSON.stringify(entry.inspections,null,2));
          fs.writeFileSync(path.join(dir,'ledger.json'),JSON.stringify(audit,null,2));
          const files=fs.readdirSync(dir);const hashes=Object.fromEntries(files.map(f=>[f,hash(fs.readFileSync(path.join(dir,f)))]));
          const result={condition:entry.condition.id,engine:entry.engine,name,path:dir,url:`/lab-artifacts/${body.batchId}/${name}/`,
            captures:SCRIPT.length,images:log.observations.filter(p=>p.valid).length,replay:true,replayComparison,scriptComparison,registeredImagesMatch:true,
            ticks:captureTicks,hashes};
          batch.manifest.runs.push(result);fs.writeFileSync(path.join(batch.dir,'manifest.json'),JSON.stringify(batch.manifest,null,2));
          sessions.delete(body.episodeId);return json(res,result);
        }
        res.writeHead(404);res.end();return;
      }
      const pathname=decodeURIComponent(url.pathname),route=routes.find(([prefix])=>pathname.startsWith(prefix));
      if(route){
        const file=path.resolve(route[1],pathname.slice(route[0].length));
        assert.ok(file.startsWith(path.resolve(route[1])+path.sep),'outside asset root');
        const stat=fs.statSync(file);assert.ok(stat.isFile(),'not a file');
        res.setHeader('Content-Length',stat.size);res.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.png')?'image/png':file.endsWith('.mjs')?'text/javascript':'application/octet-stream');
        fs.createReadStream(file).pipe(res);return;
      }
      if(url.pathname==='/')req.url='/thermal-lab.html';
      next();
    }catch(e){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.message}));}
  };
}
