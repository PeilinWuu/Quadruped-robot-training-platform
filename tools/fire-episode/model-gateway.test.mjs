import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ModelGateway,sanitizeInput,requestBody,requestParameters,parseAction,hash} from './model-gateway.mjs';
const base=new URL('../../outputs/fire_episode_v2/',import.meta.url);
const rows=fs.readFileSync(new URL('candidates/steps.jsonl',base),'utf8').trim().split('\n').map(JSON.parse);
const assets=JSON.parse(fs.readFileSync(new URL('candidates/assets.json',base)));
function input(){const v=structuredClone(rows[0].input);for(const p of v.packets)if(p.valid)p.image='data:image/png;base64,'+fs.readFileSync(new URL(assets[p.image.sha256].path,base)).toString('base64');return v;}
const config={baseUrl:'https://example.invalid',model:'test',reasoningEffort:'low',maxCompletionTokens:1024,timeoutMs:1000,maxCallsPerServerSession:1,maxCallsPerEpisode:36};
test('gateway rebuilds public input and binds actual images, excluding hidden labels',()=>{
 const v=input();v.config={scenario:'hidden'};v.map={secret:'hidden'};v.packets[0].pose.secret='hidden';v.packets[0].cues={fire:true};v.history=[];
 const clean=sanitizeInput(v),body=requestBody(clean,config,'fixed prompt'),s=JSON.stringify(body);
 assert.ok(!s.includes('hidden'));assert.ok(!s.includes('cues'));assert.equal(body.messages[1].content.filter(p=>p.type==='image_url').length,3);
 assert.equal(body.store,false);
});
test('legacy gateway request stays byte-compatible while DashScope gets its OpenAI-compatible options',()=>{
 const v=sanitizeInput(input());
 const legacy=requestBody(v,config,'fixed prompt');
 assert.deepEqual(Object.keys(legacy),['model','messages','stream','store','reasoning_effort','max_completion_tokens','response_format']);
 assert.deepEqual(legacy,{model:'test',messages:[
  {role:'system',content:'fixed prompt'},
  {role:'user',content:legacy.messages[1].content},
 ],stream:false,store:false,reasoning_effort:'low',max_completion_tokens:1024,response_format:{type:'json_object'}});
 const dashscope=requestBody(v,{...config,baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1',
  credentialProvider:'dashscope',enableThinking:false,reasoningEffort:null,maxTokens:256,omitStore:true},'fixed prompt');
 assert.deepEqual(Object.keys(dashscope),['model','messages','stream','max_tokens','enable_thinking','response_format']);
 assert.equal(dashscope.enable_thinking,false);
 assert.equal(dashscope.max_tokens,256);
 assert.equal(Object.hasOwn(dashscope,'reasoning_effort'),false);
 assert.equal(Object.hasOwn(dashscope,'max_completion_tokens'),false);
 assert.equal(Object.hasOwn(dashscope,'store'),false);
 const deterministic=requestBody(v,{...config,temperature:0},'fixed prompt');
 assert.equal(deterministic.temperature,0);
 assert.deepEqual(Object.keys(deterministic),['model','messages','stream','store','reasoning_effort','max_completion_tokens','temperature','response_format']);
 assert.equal(requestParameters(deterministic).temperature,0);
});
test('gateway rejects remote images, future packets, malformed geometry and history',()=>{
 for(const mutate of [v=>v.packets[0].image='https://example.invalid/image.png',v=>v.packets[0].tick=9999,v=>v.packets[0].pose.position=[NaN,0,0],v=>v.history=[{tick:0,action:{type:'suppress',target:'tv',duration:5,truth:1}}]]){const v=input();mutate(v);assert.throws(()=>sanitizeInput(v));}
});
test('gateway accepts synchronized observations while a bounded local task is running',()=>{
 const v=input();v.proprioception.busy=true;v.proprioception.activeTask={type:'moveTo',viewpoint:'operate',taskId:'episode-1/task-4',elapsedTicks:25,maxDurationTicks:1200};
 const clean=sanitizeInput(v);assert.equal(clean.proprioception.busy,true);assert.deepEqual(clean.proprioception.activeTask,{type:'moveTo',viewpoint:'operate',taskId:'episode-1/task-4',elapsedTicks:25,maxDurationTicks:1200});
 assert.ok(requestBody(clean,config,'prompt').messages[1].content[0].text.includes('"activeTask"'));
});
test('missing frame is sent as missing, without stale image or secret metadata',()=>{
 const v=input();v.packets[2].valid=false;v.packets[2].unavailableReason='hidden label';const clean=sanitizeInput(v);
 assert.equal(clean.packets[2].image,null);assert.equal(clean.packets[2].unavailableReason,'sensor-unavailable');
 assert.equal(requestBody(clean,config,'prompt').messages[1].content.filter(p=>p.type==='image_url').length,2);
});
test('incomplete, refused, extra-field or non-JSON responses never become actions',()=>{
 for(const c of [{finish_reason:'length',message:{content:'{"type":"stop"}'}},{finish_reason:'stop',message:{refusal:'no',content:'{"type":"stop"}'}},{finish_reason:'stop',message:{content:'```json\n{"type":"stop"}\n```'}},{finish_reason:'stop',message:{content:'{"type":"stop","truth":true}'}}])assert.throws(()=>parseAction({choices:[c]}));
});
test('transport pins credential destination, refuses redirects, logs usage, caps calls',async()=>{
 const traces=fs.mkdtempSync(path.join(os.tmpdir(),'fire-model-test-'));let request;
 const g=new ModelGateway({config,prompt:'prompt',apiKey:'test-secret-not-a-real-key',traceDirectory:traces,fetchImpl:async(url,options)=>{request={url,options};return new Response(JSON.stringify({model:'test',choices:[{finish_reason:'stop',message:{content:'{"type":"wait","duration":3}'}}],usage:{total_tokens:100}}),{status:200});}});
 const r=await g.decide(input());assert.equal(r.ok,true);assert.equal(request.url,'https://example.invalid/v1/chat/completions');assert.equal(request.options.redirect,'error');assert.equal(request.options.headers.Authorization,'Bearer test-secret-not-a-real-key');
 const text=fs.readFileSync(path.join(traces,r.callId+'.json'),'utf8');assert.ok(!text.includes('test-secret'));assert.ok(!text.includes('data:image'));assert.equal(r.usage.total_tokens,100);await assert.rejects(g.decide(input()),/budget/);
});
test('provider errors retain audit but redact secrets and never fabricate a fallback',async()=>{
 const traces=fs.mkdtempSync(path.join(os.tmpdir(),'fire-model-test-'));const key='test-secret-not-a-real-key';
 const g=new ModelGateway({config,prompt:'prompt',apiKey:key,traceDirectory:traces,fetchImpl:async()=>new Response(JSON.stringify({error:'bad '+key}),{status:401})});
 const r=await g.decide(input());assert.equal(r.ok,false);assert.equal(r.action,null);assert.equal(r.error,'provider HTTP 401');assert.ok(!fs.readFileSync(path.join(traces,r.callId+'.json'),'utf8').includes(key));
});
test('observer preview matches actual request without loading credentials or making a call',()=>{
 const g=new ModelGateway({config,prompt:'visible prompt',fetchImpl:()=>{throw Error('preview must be offline');}});
 g.credential=()=>{throw Error('preview must not access credentials');};
 const v=input();v.score={hidden:true};const inspection=g.inspect(v),body=requestBody(sanitizeInput(v),config,'visible prompt');
 assert.equal(inspection.requestSha256,hash(JSON.stringify(body)));assert.equal(inspection.metadataText,body.messages[1].content[0].text);assert.equal(inspection.attachments.length,3);assert.equal(g.calls,0);
 assert.ok(!JSON.stringify(inspection).includes('data:image'));assert.ok(!JSON.stringify(inspection).includes('hidden'));
 for(let i=0;i<3;i++)assert.equal(inspection.attachments[i].sha256,hash(Buffer.from(v.packets[i].image.slice(22),'base64')));
});
test('observer returns only final message and exact request evidence, including malformed output',async()=>{
 const traces=fs.mkdtempSync(path.join(os.tmpdir(),'fire-observer-test-')),key='observer-test-secret';let sent;
 const g=new ModelGateway({config,prompt:'prompt',apiKey:key,traceDirectory:traces,fetchImpl:async(url,options)=>{sent=options.body;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'invalid '+key,reasoning_content:'private-provider-field'}}]}));}});
 const r=await g.decide(input());assert.equal(r.ok,false);assert.equal(r.outputText,'invalid [REDACTED]');assert.equal(r.inspection.requestSha256,hash(sent));
 assert.ok(!JSON.stringify(r).includes(key));assert.ok(!JSON.stringify(r).includes('private-provider-field'));
});
