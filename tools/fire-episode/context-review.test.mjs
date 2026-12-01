import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {createReviewServer} from './context-review-server.mjs';
import {hash} from './model-gateway.mjs';

test('review server serves only checked audit products/images and rejects writes and arbitrary paths',async()=>{
  const server=createReviewServer();
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    const report=await fetch(base+'/data/report.json');assert.equal(report.status,200);
    assert.equal((await report.json()).summary.newModelCalls,0);
    const assets=await fetch(base+'/data/assets.json').then(r=>r.json()),sha=Object.keys(assets)[0];
    const response=await fetch(base+'/image/'+sha);assert.equal(response.status,200);
    assert.equal(hash(Buffer.from(await response.arrayBuffer())),sha);
    for(const url of ['/api/model-decide','/image/../../model-config.json','/data/../model-key.dpapi','/image/'+'f'.repeat(64)])
      assert.equal((await fetch(base+url)).status,404);
    assert.equal((await fetch(base+'/',{method:'POST'})).status,405);
    const foreignHostStatus=await new Promise((resolve,reject)=>{
      http.get(base+'/',{headers:{host:'external.example'}},response=>{response.resume();resolve(response.statusCode);}).on('error',reject);
    });
    assert.equal(foreignHostStatus,403);
    assert.match((await fetch(base+'/')).headers.get('content-security-policy'),/connect-src 'self'/);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('public context dataset excludes privileged review data and never references future images',()=>{
  const base=new URL('../../outputs/fire_episode_v3/context-audit/',import.meta.url);
  const rows=fs.readFileSync(new URL('contexts.jsonl',base),'utf8').trim().split('\n').map(JSON.parse);
  const forbidden=['caseId','seed','config','outcome','truthControlled','sourceSuppressed','visibleCues',
    'additionalSuppressionAfterSourceStopped','effectiveness','score','file','path','cues'];
  const check=v=>{if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){assert.ok(!forbidden.includes(k),k);check(x);}};
  for(const {input} of rows){check(input);
    const {current,historical}=input.observations;assert.ok(historical.length<=2);
    for(const g of historical)assert.ok(g.captureTick<current.captureTick);
    for(const g of [current,...historical])for(const p of g.packets){assert.ok(p.captureTick<=input.proprioception.tick);
      if(!p.valid)assert.equal(p.sha256,null);}
    assert.ok(input.taskLedger.recentExecutions.every(e=>e.endedTick<=input.proprioception.tick));
  }
  assert.equal(rows.length,275);
});
