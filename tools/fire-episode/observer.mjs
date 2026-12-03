const $=id=>document.getElementById(id);
const names={'fixed-rgb':'固定 RGB','robot-rgb':'机载 RGB','robot-thermal':'机载热像'};
const prefixes={'fixed-rgb':'fixed','robot-rgb':'robot','robot-thermal':'thermal'};
const pretty=value=>JSON.stringify(value,null,2);
export function createObserver(){
 const turns=[];let selected=-1,currentStage='待机',startedAt=0;
 function stage(text){currentStage=text;$('observer-stage').textContent=text;}
 function render(){
  const t=turns[selected];if(!t)return;
  $('turn-select').value=String(selected);$('previous-turn').disabled=selected<=0;$('next-turn').disabled=selected>=turns.length-1;
  $('turn-summary').textContent=`${t.label} · ${t.status} · 采集 t=${t.input.packets[0].simTime.toFixed(2)} s → 决策 t=${t.input.proprioception.simTime.toFixed(2)} s`;
  const r=t.reply;$('turn-meta').textContent=r?`${r.responseModel??'模型'} · ${r.latencyMs??'—'} ms · ${r.usage?.total_tokens??'—'} tokens · ${r.callId??'无请求编号'}`:'尚未取得模型返回';
  if(r?.error)$('turn-meta').textContent+=' · 请求失败：'+r.error;
  for(const p of t.input.packets){const prefix=prefixes[p.sensorId],img=$(prefix+'-image');if(p.valid)img.src=p.image;else img.removeAttribute('src');$(prefix+'-caption').textContent=`${names[p.sensorId]} · ${p.valid?'t='+p.simTime.toFixed(2)+' s':'缺帧，无图片'}`;}
  const p=t.input.proprioception;$('input-summary').textContent=`有效图像 ${t.input.packets.filter(p=>p.valid).length}/3\n位置 (${p.robot.map(v=>v.toFixed(2)).join(', ')}) m · 资源 ${p.resources.toFixed(1)}\n公开历史 ${t.input.history.length} 条 · 图像年龄 ${t.input.packets.map(p=>p.ageSeconds.toFixed(2)).join(' / ')} s\n不含隐藏源状态、效率或评分`;
  const q=t.inspection;$('system-prompt').textContent=q?.systemPrompt??'等待模型响应后回填核对详情';$('input-json').textContent=q?pretty(JSON.parse(q.metadataText)):'等待模型响应后回填核对详情';
  $('request-meta').textContent=q?pretty({model:q.model,parameters:q.parameters,requestSha256:q.requestSha256,attachments:q.attachments}):'尚无请求';
  $('model-output').textContent=r?.outputText??(r?.error?`请求失败：${r.error}`:t.preview?'仅预览输入，未调用模型':'等待模型响应');
  $('execution-output').textContent=t.execution?pretty(t.execution):t.preview?'仅预览，未执行动作':r?.ok?'已返回动作，等待执行':'尚未执行';
 }
 function update(t){const i=turns.indexOf(t);const option=$('turn-select').options[i];if(option)option.textContent=`${t.label} · ${t.status}`;if($('follow-turn').checked)selected=turns.length-1;if(i===selected||$('follow-turn').checked)render();}
 function begin(input,{preview=false}={}){const t={input:structuredClone(input),preview,label:preview?'输入预览':`决策 ${turns.filter(t=>!t.preview).length+1}`,status:preview?'核对输入':'准备请求',inspection:null,reply:null,execution:null};turns.push(t);const option=document.createElement('option');option.value=String(turns.length-1);option.textContent=t.label;if(turns.length===1)$('turn-select').replaceChildren();$('turn-select').append(option);if($('follow-turn').checked||selected<0)selected=turns.length-1;update(t);return t;}
 function reset(){turns.length=0;selected=-1;$('turn-select').replaceChildren(new Option('尚无模型请求',''));$('turn-summary').textContent='运行模型，或点击“查看当前输入”。';$('turn-meta').textContent='';for(const id of ['system-prompt','input-json','request-meta','input-summary','model-output','execution-output'])$(id).textContent='尚无数据';for(const prefix of Object.values(prefixes)){$(prefix+'-image').removeAttribute('src');$(prefix+'-caption').textContent='尚未采集';}$('previous-turn').disabled=true;$('next-turn').disabled=true;stage('待机');}
 $('turn-select').onchange=()=>{selected=Number($('turn-select').value);$('follow-turn').checked=selected===turns.length-1;render();};
 for(const [id,delta] of [['previous-turn',-1],['next-turn',1]])$(id).onclick=()=>{selected=Math.max(0,Math.min(turns.length-1,selected+delta));$('follow-turn').checked=selected===turns.length-1;render();};
 $('follow-turn').onchange=()=>{if($('follow-turn').checked&&turns.length){selected=turns.length-1;render();}};
 const show=(src,title)=>{if(!src)return;$('expanded-image').src=src;$('image-title').textContent=title;$('image-dialog').showModal();};
 document.querySelectorAll('[data-zoom]').forEach(button=>button.onclick=()=>show($('live-'+button.dataset.zoom).toDataURL('image/png'),button.getAttribute('aria-label')+' · 当前画面快照'));
 for(const prefix of Object.values(prefixes))$(prefix+'-image').onclick=()=>show($(prefix+'-image').getAttribute('src'),$(prefix+'-caption').textContent);
 $('close-image').onclick=()=>$('image-dialog').close();
 setInterval(()=>{if(currentStage==='等待模型响应')$('observer-stage').textContent=`等待模型响应 · ${((performance.now()-startedAt)/1000).toFixed(0)} s`;},500);
 reset();
 return {stage,reset,begin,inspect(t,inspection){t.inspection=inspection;t.status=t.preview?'未调用模型':'等待响应';startedAt=performance.now();update(t);},reply(t,reply){t.reply=reply;t.inspection=reply.inspection??t.inspection;t.status=reply.ok?'返回动作':'请求失败';update(t);},executing(t,action,source){t.status='执行动作';t.execution={source,action,status:'执行中'};update(t);},taskProgress(t,task){if(!t||!task)return;t.status=`本地任务 ${task.status} · ${((task.elapsedTicks??0)*.05).toFixed(1)} s`;t.execution={...(t.execution??{}),task:structuredClone(task),status:'执行中'};update(t);},executed(t,result){t.status='动作完成';t.execution={...t.execution,status:'已完成',result:structuredClone(result)};update(t);},error(t,message){t.status='检查失败';t.reply={ok:false,error:message};update(t);},get count(){return turns.length;}};
}
