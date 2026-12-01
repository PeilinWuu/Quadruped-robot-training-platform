import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';

async function page() {
  const html=fs.readFileSync(new URL('./context-review.html',import.meta.url),'utf8');
  const code=fs.readFileSync(new URL('./context-review.mjs',import.meta.url),'utf8');
  const dom=new JSDOM(html,{url:'http://127.0.0.1:8207/',runScripts:'outside-only'});
  const {window}=dom;let exported;
  window.fetch=async url=>{
    assert.match(url,/^\/data\/(report\.json|review\.json|contexts\.jsonl|manifest\.json)$/);
    return {ok:true,text:async()=>fs.readFileSync(new URL('../../outputs/fire_episode_v3/context-audit/'+url.slice(6),import.meta.url),'utf8')};
  };
  window.Blob=Blob;window.URL.createObjectURL=blob=>{exported=blob;return 'blob:test-export';};
  window.URL.revokeObjectURL=()=>{};window.HTMLAnchorElement.prototype.click=function(){};
  window.eval(code);
  for(let i=0;i<100&&window.document.documentElement.dataset.ready!=='true';i++)await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(window.document.documentElement.dataset.ready,'true');
  const get=id=>window.document.getElementById(id);
  const change=(id,value)=>{get(id).value=value;get(id).dispatchEvent(new window.Event('change'));};
  return {dom,window,get,change,getExport:async()=>JSON.parse(await exported.text())};
}

test('review filtering keeps dropout current, preserves history and handles empty matches',async()=>{
  const {dom,get,change}=await page();
  try {
    change('filter','missing');
    assert.match(get('run').selectedOptions[0].textContent,/D07/);
    assert.match(get('frames').querySelector('.current').textContent,/当前传感器缺帧/);
    assert.equal(get('frames').querySelectorAll('.current img').length,2);
    assert.ok(get('frames').querySelectorAll('img').length>2);
    change('filter','extra');change('kind','rule');
    // Some rule versions can have additional actions too; verify UI count against actual source.
    const review=JSON.parse(fs.readFileSync(new URL('../../outputs/fire_episode_v3/context-audit/review.json',import.meta.url)));
    const expectedRuns=new Set(review.filter(r=>r.kind==='rule'&&r.auditOnly.additionalSuppressionAfterSourceStopped).map(r=>r.run)).size;
    assert.equal(get('run').options.length,expectedRuns);
    if(!expectedRuns){assert.equal(get('save-review').disabled,true);assert.match(get('frames').textContent,/没有匹配/);}
  }finally{dom.window.close();}
});

test('review saves explicit annotations separately, persists across steps and exports unapproved provenance',async()=>{
  const {dom,window,get,change,getExport}=await page();
  try {
    const rowId=window.document.documentElement.dataset.rowId;
    change('evidence-label','uncertain');change('action-label','unreviewed');
    get('review-note').value='UI test fixture, not a research annotation.';
    get('save-review').click();assert.match(get('review-status').textContent,/已保存在当前浏览器/);
    get('next').click();get('previous').click();
    assert.equal(get('evidence-label').value,'uncertain');assert.match(get('review-note').value,/UI test fixture/);
    get('export-review').click();const result=await getExport();
    assert.equal(result.approvedForTraining,false);
    assert.equal(result.annotations[rowId].action,'unreviewed');
    assert.match(result.sourceProducts['contexts.jsonl'],/^[a-f0-9]{64}$/);
    assert.equal(Object.keys(result.annotations).length,1);
    assert.equal(result.annotations[rowId].evidence,'uncertain');
  }finally{dom.window.close();}
});
