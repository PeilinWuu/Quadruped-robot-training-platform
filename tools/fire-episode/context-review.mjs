const $=id=>document.getElementById(id);
const names={'fixed-rgb':'室内固定 RGB','robot-rgb':'机器狗 RGB','robot-thermal':'机器狗相对热像'};
const reasons={'before-latest-completed-skill':'最近一次处置前','first-capture-after-latest-completed-skill':'处置完成后的首次观测','recent-distinct-capture':'最近历史观测'};
const pretty=v=>JSON.stringify(v,null,2);
const actionText=a=>a.type==='suppress'?`模拟处置 ${a.target} · ${a.duration} s`:a.type==='moveTo'?`移动至 ${a.viewpoint}`:a.type==='wait'?`等待 ${a.duration} s`:a.type==='report'?`报告 ${a.conclusion}`:'停止';
let rows=[],contexts=new Map(),selectedRows=[],position=0,annotations={},storageKey='',manifest;
const element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
function accepted(row){const kind=$('kind').value,filter=$('filter').value;if(kind!=='all'&&kind!==row.kind)return false;
  return filter==='all'||filter==='extra'&&row.auditOnly.additionalSuppressionAfterSourceStopped
    ||filter==='unreachable'&&row.auditOnly.unreachableMove
    ||filter==='missing'&&!contexts.get(row.rowId).observations.current.packets[2].valid;
}
function runOptions(){const previous=$('run').value,candidates=rows.filter(accepted),runs=[...new Set(candidates.map(r=>r.run))];
  $('run').replaceChildren();for(const run of runs){const r=candidates.find(r=>r.run===run);$('run').append(new Option(`${r.caseId} · ${r.label} · ${r.kind==='vlm'?'模型':'规则'}`,run));}
  if(runs.includes(previous))$('run').value=previous;selectRun();
}
function selectRun(){selectedRows=rows.filter(r=>accepted(r)&&r.run===$('run').value);position=0;$('step').replaceChildren();
  selectedRows.forEach((r,i)=>$('step').append(new Option(`第 ${r.index+1} 步 · ${(r.execution.startedTick*.05).toFixed(2)} s`,String(i))));render();
}
function showZoom(ref){$('zoom-image').src='/image/'+ref.sha256;$('zoom-title').textContent=`${names[ref.sensorId]} · t=${(ref.captureTick*.05).toFixed(2)} s`;$('zoom').showModal();}
function frameGroup(group,current){const box=element('section',undefined,'capture'+(current?' current':''));
  const heading=element('div',undefined,'capture-heading');heading.append(element('h3',current?'当前观测':reasons[group.selectionReason]),element('span',`t=${(group.captureTick*.05).toFixed(2)} s · tick ${group.captureTick}${current?'':' · 历史图片，不是新采样'}`));box.append(heading);
  const grid=element('div',undefined,'cameras');for(const p of group.packets){const f=element('figure');
    if(p.valid){const img=element('img');img.alt=`${names[p.sensorId]}，${(p.captureTick*.05).toFixed(2)} 秒`;img.src='/image/'+p.sha256;img.addEventListener('click',()=>showZoom(p));f.append(img);}
    else f.append(element('div','当前传感器缺帧；历史图片不能替代','missing'));
    f.append(element('figcaption',`${names[p.sensorId]} · ${p.valid?'有效':'缺帧'} · 年龄 ${p.ageSeconds.toFixed(2)} s`));grid.append(f);
  }box.append(grid);return box;
}
function render(){const row=selectedRows[position];$('previous').disabled=!row||position===0;$('next').disabled=!row||position===selectedRows.length-1;$('step').value=String(position);
  if(!row){$('frames').replaceChildren(element('p','当前筛选没有匹配记录。','empty'));for(const id of ['cost','timing','actual-action','receipt','action-time','ledger','ledger-json','context','audit'])$(id).textContent='';$('save-review').disabled=true;return;}
  $('save-review').disabled=false;const input=contexts.get(row.rowId),o=input.observations;
  $('frames').replaceChildren(frameGroup(o.current,true),...o.historical.map(g=>frameGroup(g,false)));
  if(!o.historical.length)$('frames').append(element('p','当前没有更早时刻的历史观测。','empty'));
  $('cost').textContent=`${o.imageCount} 张有效图像 · ${(row.contextCost.totalBytes/1048576).toFixed(2)} MiB PNG`;
  $('timing').textContent=`决策 t=${input.proprioception.simTime.toFixed(2)} s · 历史最多 2 个时刻 · 图像为原始文件，未重新生成`;
  $('actual-action').textContent=actionText(row.execution.action);$('receipt').textContent=`回执：${row.execution.result.reason}${row.execution.result.used===undefined?'':` · 资源消耗 ${row.execution.result.used.toFixed(2)}`}`;
  $('action-time').textContent=`开始 ${(row.execution.startedTick*.05).toFixed(2)} s → 结束 ${(row.execution.endedTick*.05).toFixed(2)} s`;
  const ledger=input.taskLedger;$('ledger').replaceChildren(element('p',`本步之前已执行 ${ledger.totalExecutions} 个动作。`));
  for(const t of ledger.targets){if(!t.attempts)continue;const div=element('div',undefined,'ledger-row');div.append(element('p',`${t.target} · 已执行处置 ${t.completedSkills} 次 · 消耗 ${t.resourceUsed.toFixed(2)}`));
    if(t.verificationPending)div.append(element('span','效果仍需视觉证据核验','tag'));$('ledger').append(div);}
  if(!ledger.targets.some(t=>t.attempts))$('ledger').append(element('p','尚未执行处置。','muted'));
  for(const f of ledger.failedMoves){$('ledger').append(element('p',`移动 ${f.viewpoint} 曾失败：${f.reason}${f.sameStartAndMap?'（当前位置与地图未变）':'（当前位置或地图已变，可重新考虑）'}`,'muted'));}
  $('ledger-json').textContent=pretty(ledger);$('context').textContent=pretty(input);$('audit').textContent=pretty(row.auditOnly);
  const annotation=annotations[row.rowId]??{};$('evidence-label').value=annotation.evidence??'unreviewed';$('action-label').value=annotation.action??'unreviewed';$('review-note').value=annotation.note??'';
  $('review-status').textContent=annotation.savedAt?'本步已保存审核；仍需统一审核后才能进入训练。':'本步尚未审核。';
  document.documentElement.dataset.rowId=row.rowId;
}
function saveReview(){const row=selectedRows[position];if(!row)return;annotations[row.rowId]={evidence:$('evidence-label').value,action:$('action-label').value,note:$('review-note').value.slice(0,4000),savedAt:new Date().toISOString()};
  try{localStorage.setItem(storageKey,JSON.stringify(annotations));$('review-status').textContent='已保存在当前浏览器。请导出后纳入统一审核。';}catch(e){$('review-status').textContent='浏览器保存失败，请立即导出当前审核：'+e.message;}
}
async function init(){const response=await Promise.all(['/data/report.json','/data/review.json','/data/contexts.jsonl','/data/manifest.json'].map(u=>fetch(u).then(r=>{if(!r.ok)throw Error(`读取失败 ${r.status}`);return r.text();})));
  const report=JSON.parse(response[0]);rows=JSON.parse(response[1]);contexts=new Map(response[2].trim().split('\n').map(JSON.parse).map(r=>[r.rowId,r.input]));manifest=JSON.parse(response[3]);
  storageKey='fire-context-review-v1:'+manifest.products['review.json'];
  try{annotations=JSON.parse(localStorage.getItem(storageKey)??'{}');}catch{annotations={};}
  const s=report.summary;$('metrics').replaceChildren();for(const [value,label] of [[s.runs,'已核对原始回合'],[s.decisions,'可复盘决策点'],[s.modelAdditionalSuppressionAfterSourceStopped,'模型追加处置 · 真值事后审查'],[s.newModelCalls,'本轮新增模型调用']]){const div=element('div',undefined,'metric');div.append(element('strong',String(value)),element('span',label));$('metrics').append(div);}
  $('footer').textContent=`来源：固定开发批次 · ${s.exactProviderRequestsVerified} 次原始请求已重建核对 · 所有回合共用 ${s.distinctSceneSourceAssetGroups} 组房间与火场资产 · 热像是相对表面热状态 · 尚未训练或验证新策略。`;
  runOptions();document.documentElement.dataset.ready='true';
}
$('kind').onchange=runOptions;$('filter').onchange=runOptions;$('run').onchange=selectRun;
$('step').onchange=()=>{position=Number($('step').value);render();};$('previous').onclick=()=>{position--;render();};$('next').onclick=()=>{position++;render();};
$('close-zoom').onclick=()=>$('zoom').close();$('save-review').onclick=saveReview;
$('export-review').onclick=()=>{const payload={schema:'fire-human-review-v1',exportedAt:new Date().toISOString(),sourceProducts:manifest.products,annotations,approvedForTraining:false};
 const url=URL.createObjectURL(new Blob([pretty(payload)],{type:'application/json'})),a=element('a');a.href=url;a.download='fire-evidence-review.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
init().catch(e=>{$('error').textContent=e.message;console.error(e);});
