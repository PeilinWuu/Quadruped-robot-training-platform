import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {GC_MODES,POLICY_ACTIONS,TV_SLOT_ACTIONS} from './local-policy-protocol.mjs';
import {GC_ACTIONS,GC_FEATURE_NAMES,GC_FEATURE_SCHEMA,GC_YOLO_FEATURE_NAMES} from './policy-training/gc-features.mjs';
import {FEATURE_NAMES,FEATURE_SCHEMA} from './policy-training/features.mjs';
export const checkpointDirectory=fileURLToPath(new URL('./policy-training/checkpoints/',import.meta.url));
export const gcCheckpointDirectory=fileURLToPath(new URL('./policy-training/gc-checkpoints/',import.meta.url));
export const POLICY_VARIANTS=['gru_pixel','gru_pixel_yolo','mlp_ledger','mlp_reactive'];
const gcVariants=Object.values(GC_MODES);
export const ALL_POLICY_VARIANTS=[...POLICY_VARIANTS,...gcVariants];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const schemaHashes=Object.fromEntries(['gc','feature'].map(name=>[name,
 sha(fs.readFileSync(new URL('./policy-training/'+name+'-schema.json',import.meta.url)))]));
function validGcMetadata(metadata,variant){
 const slots=variant===GC_MODES.GC_tv_slots;
 const actions=slots?POLICY_ACTIONS:GC_ACTIONS;
 const width=slots?FEATURE_NAMES.length:GC_FEATURE_NAMES.length+
  (variant===GC_MODES.GC_yolo_all?GC_YOLO_FEATURE_NAMES.length:0);
 const scope=slots?'tv_only':variant.replace(/^gc_gru_(?:yolo_)?/,'');
 return metadata?.schema==='fire-gc-model-v1'&&metadata.variant===variant&&metadata.scope===scope&&
  metadata.featureSchema===(slots?FEATURE_SCHEMA.version:GC_FEATURE_SCHEMA)&&
  metadata.featureSchemaSha256===schemaHashes[slots?'feature':'gc']&&metadata.inputWidth===width&&
  Number.isFinite(metadata.temperature)&&metadata.temperature>0&&
  JSON.stringify(metadata.actions)===JSON.stringify(actions)&&
  (!slots||JSON.stringify(metadata.supportedActionIndices)===JSON.stringify(TV_SLOT_ACTIONS));
}
const normalizeVariant=variant=>variant==='mlp_no_history'?'mlp_ledger':variant;
export class LocalPolicyWorker{
 constructor({python=process.env.FIRE_VISION_PYTHON||'D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe',directory=process.env.FIRE_POLICY_DIR||checkpointDirectory,gcDirectory=gcCheckpointDirectory,script=fileURLToPath(new URL('./local-policy-worker.py',import.meta.url))}={}){this.python=python;this.directory=directory;this.gcDirectory=gcDirectory;this.script=script;this.child=null;this.pending=[];this.buffer='';this.ready=null;}
 info(variant){
  variant=normalizeVariant(variant);
  if(!ALL_POLICY_VARIANTS.includes(variant))throw Error('unknown local policy variant');
  const gc=gcVariants.includes(variant),directory=gc?this.gcDirectory:this.directory;
  const model=path.join(directory,variant+'.pt'),meta=path.join(directory,variant+'.json');
  const pythonAvailable=fs.existsSync(this.python),scriptAvailable=fs.existsSync(this.script),modelAvailable=fs.existsSync(model);
  let metadata=null;
  if(fs.existsSync(meta))try{metadata=JSON.parse(fs.readFileSync(meta,'utf8'));}catch{}
  const weightsSha256=modelAvailable?sha(fs.readFileSync(model)):null;
  const available=pythonAvailable&&scriptAvailable&&modelAvailable&&metadata?.weightsSha256===weightsSha256&&
   (gc?validGcMetadata(metadata,variant):metadata.featureSchema===FEATURE_SCHEMA.version);
  return {available,weightsSha256,pythonAvailable,scriptAvailable,modelAvailable,variant,modelPath:model,
   hybridThreshold:metadata?.hybridThreshold??null,hybridMarginThreshold:metadata?.hybridMarginThreshold??null,
   inputWidth:metadata?.inputWidth??null};
 }
 async start(variant){variant=normalizeVariant(variant);if(this.child&&this.variant===variant)return this.ready;if(this.child)await this.close();const info=this.info(variant);if(!info.available)throw Error(`local policy checkpoint unavailable: ${variant}`);this.variant=variant;const child=spawn(this.python,['-u',this.script,info.modelPath,variant],{stdio:['pipe','pipe','pipe'],windowsHide:true});this.child=child;this.buffer='';this.ready=new Promise((resolve,reject)=>{this.readyResolve=resolve;this.readyReject=reject;});child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>this.onData(chunk));child.stderr.on('data',()=>{});child.on('error',e=>{if(this.child===child)this.fail(e);});child.on('exit',(code,sig)=>{if(this.child===child)this.fail(Error(`policy worker exited (${code??sig??'unknown'})`));});return this.ready;}
 onData(chunk){this.buffer+=chunk;while(true){const at=this.buffer.indexOf('\n');if(at<0)break;const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);if(!line)continue;let value;try{value=JSON.parse(line);}catch{this.fail(Error('invalid policy worker JSON'));continue;}if(this.readyResolve){if(value.ready){this.readyResolve(value);this.readyResolve=null;this.readyReject=null;continue;}if(value.error){this.fail(Error(value.error));continue;}}const item=this.pending.shift();if(item){clearTimeout(item.timer);value.error?item.reject(Error(value.error)):item.resolve(value);}}}
 fail(error){if(this.readyReject){this.readyReject(error);this.readyResolve=null;this.readyReject=null;}for(const x of this.pending.splice(0)){clearTimeout(x.timer);x.reject(error);}const c=this.child;this.child=null;if(c&&!c.killed)c.kill();}
 async infer(variant,sequence){variant=normalizeVariant(variant);const info=await this.start(variant);if(this.pending.length)throw Error('policy worker busy');if(!Array.isArray(sequence)||!sequence.length||sequence.length>256||sequence.some(v=>!Array.isArray(v)||v.some(x=>!Number.isFinite(x))))throw Error('invalid public feature sequence');return new Promise((resolve,reject)=>{const item={resolve,reject,timer:setTimeout(()=>this.fail(Error('policy inference timeout')),30000)};this.pending.push(item);this.child.stdin.write(JSON.stringify({sequence})+'\n',e=>{if(e)this.fail(e);});});}
 close(){if(!this.child)return Promise.resolve();this.fail(Error('policy worker closed'));return Promise.resolve();}
}
