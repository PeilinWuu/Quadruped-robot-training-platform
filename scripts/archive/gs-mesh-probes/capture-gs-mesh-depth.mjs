// Local development experiment. Reuses the application's GS-only depth pass.
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const asset = resolve(process.env.GS_MESH_ASSET ?? 'D:/interiorgs_data/office_01/scene_yup.sog');
const output = resolve(process.env.GS_MESH_OUTPUT ?? 'tmp/gs-mesh-validation/office_01');
const base = process.env.GS_MESH_BASE_URL ?? 'http://127.0.0.1:5173';
const modulePath = process.env.PLAYWRIGHT_MODULE ?? resolve(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const { chromium } = await import(pathToFileURL(modulePath).href);
await fs.mkdir(resolve(output, 'depth'), {recursive:true});
await fs.mkdir(resolve(output, 'rgb'), {recursive:true});
const cameras = [];
// Office-specific free-view sampling in the existing viewer's Y-up coordinates.
const positions = [[0,0],[2,0],[4,0],[8.5,0],[0,3],[2.5,3],[5.733851,3.393766],[8,3],[0,5],[3,5],[5,5],[8.5,5]];
for (const [x,z] of positions) for (const [height,pitchDegrees] of [[.9,-20],[1.8,15]]) {
  for (let direction=0; direction<8; direction++) {
    const yaw=direction*Math.PI/4, pitch=pitchDegrees*Math.PI/180;
    cameras.push({position:[x,height,z],target:[x+Math.cos(yaw)*Math.cos(pitch),height+Math.sin(pitch),z+Math.sin(yaw)*Math.cos(pitch)],split:'fusion'});
  }
}
for (const [name,position,target] of [
  ['table',[5.733851,1.2,3.393766],[2.918893,.612,3.393766]],
  ['sofa',[6.147518,1.2,2.668794],[9.347518,.663349,2.668794]],
  ['curtain',[8.609968,2.4,1.200738],[8.609968,3.020080,-1.999262]],
]) cameras.push({name,position,target,split:'validation'});
if (process.env.GS_MESH_CAMERAS) {
  const custom=JSON.parse(await fs.readFile(process.env.GS_MESH_CAMERAS,'utf8'));
  if(!Array.isArray(custom)||!custom.length)throw new Error('Custom camera list must be nonempty');
  cameras.splice(0,cameras.length,...custom);
}
const manifest = {
  schema:'gs-depth-tsdf-experiment-v1', asset, assetSha256:createHash('sha256').update(await fs.readFile(asset)).digest('hex'),
  engine:'PlayCanvas 2.21.1', depthDefinition:'positive camera-forward Z; nearest alpha-accepted GS picking fragment; not expected/median composited GS depth',
  coordinateSystem:'existing viewer world, Y up', unit:'existing scene units, treated as metres; not independently calibrated',
  storage:'little-endian float32; top-left origin; invalid=0', alphaClip:.3,
  cameraConvention:'cameraWorld column-major, camera right/up/back; OpenCV cameraWorld = cameraWorld @ diag(1,-1,-1,1)',
  frames:[], errors:[],
};
const browser = await chromium.launch({channel:'msedge',headless:true,args:['--enable-gpu','--use-angle=d3d11','--disable-background-timer-throttling']});
try {
  const page = await browser.newPage({viewport:{width:640,height:480}});
  page.on('pageerror',error=>manifest.errors.push(String(error)));
  await page.route('**/gs/local/mesh-validation.sog',route=>route.fulfill({path:asset,contentType:'application/octet-stream'}));
  await page.goto(base+'/tools/gs-mesh/fixture.html');
  await page.waitForFunction(()=>window.ready,undefined,{timeout:120000});
  manifest.gpu = await page.evaluate(()=>{
    const gl=document.querySelector('canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
    return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
  });
  for (let i=0; i<cameras.length; i++) {
    const view=cameras[i];
    const sequence=await page.evaluate(view=>{
      const runtime=window.runtime,c=runtime.cameraEntity;
      c.camera.fov=75;c.camera.nearClip=.03;c.camera.farClip=20;
      c.setPosition(...view.position);c.lookAt(...view.target);
      return runtime.getLatestDepthFrame()?.sequence??0;
    },view);
    // Two completed readbacks discard any in-flight frame from the previous pose.
    await page.waitForFunction(sequence=>(window.runtime.getLatestDepthFrame()?.sequence??0)>=sequence+2,sequence,{timeout:30000});
    const frame=await page.evaluate(()=>{
      const r=window.runtime,f=r.getLatestDepthFrame(),c=r.cameraEntity.camera;
      const bytes=new Uint8Array(f.values.length*4),data=new DataView(bytes.buffer);
      let valid=0,minimum=Infinity,maximum=0;
      for(let j=0;j<f.values.length;j++){
        const d=f.values[j];data.setFloat32(j*4,d,true);
        if(d>0){valid++;minimum=Math.min(minimum,d);maximum=Math.max(maximum,d);}
      }
      let binary='';for(let j=0;j<bytes.length;j+=32768)binary+=String.fromCharCode(...bytes.subarray(j,j+32768));
      return {width:f.width,height:f.height,sequence:f.sequence,valid,minimum,maximum,
        cameraWorld:Array.from(r.cameraEntity.getWorldTransform().data),projection:Array.from(c.projectionMatrix.data),
        near:c.nearClip,far:c.farClip,base64:btoa(binary)};
    });
    const id=String(i).padStart(4,'0');
    await fs.writeFile(resolve(output,'depth',id+'.f32'),Buffer.from(frame.base64,'base64'));
    delete frame.base64;
    if(view.split==='validation'||i%32===0)await page.locator('canvas').screenshot({path:resolve(output,'rgb',id+'.png')});
    manifest.frames.push({...view,...frame,file:'depth/'+id+'.f32',id});
    if(i%16===0||i===cameras.length-1)console.log(`Captured ${i+1}/${cameras.length}, valid ${(100*frame.valid/(frame.width*frame.height)).toFixed(1)}%`);
    await fs.writeFile(resolve(output,'manifest.json'),JSON.stringify(manifest,null,2));
  }
  if(manifest.errors.length)throw new Error(manifest.errors.join('\n'));
  console.log(`Depth capture complete: ${output}`);
} finally {await browser.close();}
