import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash} from './model-gateway.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const folder=path.join(root,'outputs/fire_episode_v3/context-audit');
const web=path.join(root,'tools/fire-episode');

export function createReviewServer() {
  const manifest=JSON.parse(fs.readFileSync(path.join(folder,'manifest.json')));
  const data=new Map();
  for(const [name,expected] of Object.entries(manifest.products)) {
    if(!['report.json','review.json','contexts.jsonl','assets.json'].includes(name)) throw Error('unknown audit artifact');
    const bytes=fs.readFileSync(path.join(folder,name));
    if(hash(bytes)!==expected) throw Error('audit artifact hash mismatch: '+name);
    data.set('/data/'+name,bytes);
  }
  data.set('/data/manifest.json',Buffer.from(JSON.stringify(manifest)));
  const assets=JSON.parse(data.get('/data/assets.json'));
  const images=new Map();
  for(const [sha,asset] of Object.entries(assets)) {
    if(!/^[a-f0-9]{64}$/.test(sha) || !/^outputs\/fire_episode_v2\/(model_runs|runs)\/[\w-]+\/sensor-\d+\.png$/.test(asset.path))
      throw Error('invalid audit asset');
    images.set('/image/'+sha,{file:path.join(root,asset.path),sha});
  }
  const staticFiles=new Map([
    ['/', ['context-review.html','text/html; charset=utf-8']],
    ['/context-review.mjs',['context-review.mjs','text/javascript; charset=utf-8']],
    ['/context-review.css',['context-review.css','text/css; charset=utf-8']],
  ]);
  return http.createServer((req,res)=>{
    try {
      if(!/^127\.0\.0\.1:\d+$/.test(req.headers.host??'') && !/^localhost:\d+$/.test(req.headers.host??'')) {
        res.writeHead(403);res.end('local host required');return;
      }
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end('read-only review');return;}
      const url=new URL(req.url,'http://127.0.0.1');let body,type;
      if(staticFiles.has(url.pathname)) {
        const [name,mime]=staticFiles.get(url.pathname);body=fs.readFileSync(path.join(web,name));type=mime;
      } else if(data.has(url.pathname)) {
        body=data.get(url.pathname);type=url.pathname.endsWith('.jsonl')?'application/x-ndjson':'application/json';
      } else if(images.has(url.pathname)) {
        const image=images.get(url.pathname);body=fs.readFileSync(image.file);type='image/png';
        if(hash(body)!==image.sha) throw Error('source image hash mismatch');
      } else {res.writeHead(404);res.end('not found');return;}
      res.writeHead(200,{'Content-Type':type,'Content-Length':body.length,'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'self'; img-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
      res.end(req.method==='HEAD'?undefined:body);
    } catch(error){res.writeHead(500,{'Content-Type':'text/plain'});res.end(error.message);}
  });
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  createReviewServer().listen(8207,'127.0.0.1',()=>console.log('Offline context review: http://127.0.0.1:8207 (no model calls)'));
}
