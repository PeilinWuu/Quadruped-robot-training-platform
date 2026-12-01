import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import {createReadStream} from 'node:fs';
import {mkdir,writeFile,stat,readFile} from 'node:fs/promises';
import {resolve,sep,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {ModelGateway} from './model-gateway.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
function middleware(server){const gateway=new ModelGateway();server.middlewares.use(async(req,res,next)=>{
 try{
  if(req.url?.startsWith('/api/')){
   if(!['127.0.0.1:8206','localhost:8206'].includes(req.headers.host)||req.headers.origin&&!['http://127.0.0.1:8206','http://localhost:8206'].includes(req.headers.origin)){res.writeHead(403);res.end('local origin required');return;}
  }
  if(req.url==='/api/model-info'&&req.method==='GET'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(gateway.info()));return;}
  if(req.url==='/api/model-inspect'&&req.method==='POST'){
   if(!req.headers['content-type']?.startsWith('application/json'))throw Error('JSON required');
   let bytes=0,chunks=[];for await(const c of req){bytes+=c.length;if(bytes>20*1024*1024)throw Error('model input too large');chunks.push(c);}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(gateway.inspect(JSON.parse(Buffer.concat(chunks)))));return;
  }
  if(req.url==='/api/model-decide'&&req.method==='POST'){
   if(!req.headers['content-type']?.startsWith('application/json'))throw Error('JSON required');
   let bytes=0,chunks=[];for await(const c of req){bytes+=c.length;if(bytes>20*1024*1024)throw Error('model input too large');chunks.push(c);}
   const result=await gateway.decide(JSON.parse(Buffer.concat(chunks)));res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return;
  }
  if(req.url==='/api/save-run'&&req.method==='POST'){
   let length=0,chunks=[];for await(const chunk of req){length+=chunk.length;if(length>48*1024*1024){res.writeHead(413);res.end();return;}chunks.push(chunk);}
   const log=JSON.parse(Buffer.concat(chunks));if(!['fire-episode-v1','fire-episode-v2'].includes(log.schema)||!Array.isArray(log.observations))throw Error('invalid log');
   const name=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,6),dir=join(root,log.schema==='fire-episode-v2'?(log.policyKind==='vlm'?'outputs/fire_episode_v2/model_runs':'outputs/fire_episode_v2/runs'):'outputs/fire_episode_v1/runs',name);await mkdir(dir,{recursive:true});
   for(let i=0;i<log.observations.length;i++){
    const o=log.observations[i];if(typeof o.image==='string'&&o.image.startsWith('data:image/png;base64,')){
     const bytes=Buffer.from(o.image.slice(22),'base64'),file=`sensor-${String(i).padStart(3,'0')}.png`;await writeFile(join(dir,file),bytes);
     o.image={file,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length};
    }
   }
   log.implementation={};for(const file of ['episode-v1.mjs','episode-v2.mjs','policy-v2.mjs','protocol.mjs','suite.mjs','viewer.mjs','observer.mjs','index.html','observer.css','volume.mjs','stove-anomaly.mjs','prepare_navigation.py'])log.implementation[file]=createHash('sha256').update(await readFile(join(root,'tools/fire-episode',file))).digest('hex');
   if(log.policyKind==='vlm')for(const file of ['model-gateway.mjs','model-config.json','model-prompt.txt','vite.config.mjs'])log.implementation[file]=createHash('sha256').update(await readFile(join(root,'tools/fire-episode',file))).digest('hex');
   if(log.schema==='fire-episode-v2')log.manifestSha256=createHash('sha256').update(await readFile(join(root,'tools/fire-episode/suite-manifest.json'))).digest('hex');
   await writeFile(join(dir,'episode.json'),JSON.stringify(log,null,2));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({path:dir,observations:log.observations.length}));return;
  }
  const routes=[['/episode-data/',join(root,'outputs/fire_episode_v1')],['/apartment/',join(root,'outputs/home_flat_model_v04')],['/robot-visuals/',join(root,'public/robot-visuals')]];
  const path=decodeURIComponent((req.url??'').split('?')[0]),route=routes.find(([prefix])=>path.startsWith(prefix));
  if(route){
   const file=resolve(route[1],path.slice(route[0].length));if(!file.startsWith(resolve(route[1])+sep)){res.writeHead(403);res.end();return;}
   const info=await stat(file);if(!info.isFile()){res.writeHead(404);res.end();return;}
   res.setHeader('Content-Length',info.size);res.setHeader('Content-Type',file.endsWith('.json')?'application/json':file.endsWith('.png')?'image/png':'application/octet-stream');createReadStream(file).pipe(res);return;
  }
  next();
 }catch(e){res.writeHead(400,{'Content-Type':'text/plain'});res.end(String(e.message));}
});}
export default defineConfig({root:fileURLToPath(new URL('.',import.meta.url)),publicDir:false,
 plugins:[{name:'episode-local-assets',configureServer:middleware,configurePreviewServer:middleware}],
 server:{host:'127.0.0.1',port:8206,strictPort:true,fs:{allow:[root]}},preview:{host:'127.0.0.1',port:8206,strictPort:true},
 build:{outDir:join(root,'outputs/fire_episode_v1/web'),emptyOutDir:true}});
