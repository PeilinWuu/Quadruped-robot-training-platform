import {defineConfig} from 'vite';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
export default defineConfig({server:{host:'127.0.0.1',port:5191,strictPort:true},plugins:[{
 name:'houdini-local-assets',configureServer(server){server.middlewares.use(async(req,res,next)=>{
  try{
   const url=decodeURIComponent((req.url||'').split('?')[0]);
   const root=resolve('D:/interiorgs_data/houdini-gs');
   let file;
   if(url.startsWith('/houdini-assets/')){
    file=resolve(root,url.slice('/houdini-assets/'.length));
    if(!file.startsWith(root+sep)||!['.json','.bin','.png','.mp4','.html'].includes(extname(file))){res.statusCode=403;res.end();return;}
   }else if(url==='/gs/local/houdini-office.sog')file='D:/interiorgs_data/office_01/scene_yup.sog';
   else if(url==='/houdini-proxy.glb')file=resolve('tmp/gs-mesh-validation/office_01/room_mesh.glb');
   else if(url.startsWith('/houdini-baseline/')){
    const base=resolve('D:/interiorgs_data/office_01/fire_playback_v2/table_high_test');
    file=resolve(base,url.slice('/houdini-baseline/'.length));
    if(!file.startsWith(base+sep)){res.statusCode=403;res.end();return;}
   }else return next();
   const s=await stat(file);if(!s.isFile())throw Error();
   res.setHeader('Content-Length',s.size);res.setHeader('Cache-Control','no-store');
   res.setHeader('Content-Type',({'.json':'application/json','.png':'image/png','.mp4':'video/mp4','.html':'text/html; charset=utf-8'})[extname(file)]||'application/octet-stream');
   createReadStream(file).pipe(res);
  }catch{res.statusCode=404;res.end('Asset unavailable');}
 });}
}]});
