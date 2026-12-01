import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const DEFAULT_PYTHON='D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe';
const DEFAULT_MODEL=path.join(root,'src-tauri/resources/fire-runtime/best.pt');

export class LocalVisionWorker {
 constructor({python=process.env.FIRE_VISION_PYTHON||DEFAULT_PYTHON,
              model=process.env.FIRE_VISION_MODEL||DEFAULT_MODEL,
              script=fileURLToPath(new URL('./local-vision-worker.py',import.meta.url))}={}){
  this.python=python;this.model=model;this.script=script;this.child=null;this.pending=[];this.buffer='';this.ready=null;
 }
 info(){
  const available=fs.existsSync(this.python)&&fs.existsSync(this.model)&&fs.existsSync(this.script);
  return {available,running:Boolean(this.child),model:'YOLO11n-seg',checkpoint:available?path.basename(this.model):null,
    checkpointBytes:available?fs.statSync(this.model).size:null,
    pythonAvailable:fs.existsSync(this.python),modelAvailable:fs.existsSync(this.model),scriptAvailable:fs.existsSync(this.script)};
 }
 async start(){
  if(this.child)return this.ready;
  const status=this.info();if(!status.available)throw Error('本地感知运行时或模型权重不可用；请检查 FIRE_VISION_PYTHON / FIRE_VISION_MODEL');
  const child=spawn(this.python,['-u',this.script,this.model],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  this.child=child;this.buffer='';this.ready=new Promise((resolve,reject)=>{this.readyResolve=resolve;this.readyReject=reject;});
  child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>this.#onData(chunk));
  child.stderr.on('data',()=>{});
  child.on('error',error=>this.#fail(error));
  child.on('exit',(code,signal)=>this.#fail(Error(`本地感知 worker 已退出 (${code??signal??'unknown'})`)));
  const timer=setTimeout(()=>this.#fail(Error('本地感知模型加载超时（120 秒）')),120_000);timer.unref?.();
  try{return await this.ready;}finally{clearTimeout(timer);}
 }
 #onData(chunk){
  this.buffer+=chunk;
  while(true){const at=this.buffer.indexOf('\n');if(at<0)break;const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);if(!line)continue;
   let value;try{value=JSON.parse(line);}catch{this.#fail(Error('本地感知 worker 返回非法 JSON'));continue;}
   if(this.readyResolve){if(value.ready){this.readyResolve(value);this.readyResolve=null;this.readyReject=null;continue;}if(value.error){this.#fail(Error(value.error));continue;}}
   const item=this.pending.shift();if(item){clearTimeout(item.timer);value.error?item.reject(Error(value.error)):item.resolve(value);}
  }
 }
 #fail(error){
  if(this.readyReject){this.readyReject(error);this.readyResolve=null;this.readyReject=null;}
  for(const item of this.pending.splice(0)){clearTimeout(item.timer);item.reject(error);}
  const child=this.child;this.child=null;if(child&&!child.killed)child.kill();
 }
 async infer(image){
  if(typeof image!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(image)||image.length>2_700_000)throw Error('观测必须是 2 MB 以内的内联 PNG/JPEG/WebP');
  await this.start();
  if(this.pending.length)throw Error('本地感知 worker 正在处理上一帧');
  return new Promise((resolve,reject)=>{
   const item={resolve,reject,timer:setTimeout(()=>this.#fail(Error('本地感知推理超时（30 秒）')),30_000)};
   this.pending.push(item);
   this.child.stdin.write(JSON.stringify({image})+'\n',error=>{if(error)this.#fail(error);});
  });
 }
 close(){this.#fail(Error('本地感知 worker 已关闭'));}
}
