const $=id=>document.getElementById(id);
const names={'fixed-rgb':'固定 RGB','robot-rgb':'机载 RGB','robot-thermal':'机载热像'};
const prefixes={'fixed-rgb':'fixed','robot-rgb':'robot','robot-thermal':'thermal'};
const targets={'tv':'电视','stove':'灶台','table':'餐桌（新目标）'};
const conclusions={'normal':'正常无异常','controlled':'火情已受控','unresolved':'证据不足 / 未确认'};
const pretty=value=>JSON.stringify(value,null,2);
const targetName=id=>targets[id]??id??'目标';

const reasonMap={
  'arrived':['ok','✅ 已导航到位'],
  'survey-complete':['ok','✅ 已完成近距巡查与三路采样'],
  'suppression-verification-window-complete':['ok','✅ 已完成到位处置与留守热像复核采样'],
  'observation-window-complete':['ok','✅ 已完成间隔观察窗口采样'],
  'wait-complete':['ok','✅ 等待观察结束'],
  'skill-executed':['ok','✅ 抽象处置技能已执行（仍需看后续热像确认）'],
  'report-recorded':['ok','✅ 结案报告已提交并由评分器判定'],
  'report-public-evidence-confirmed':['ok','✅ 安全护栏核验通过，允许结案'],
  'report-current-rgb-anomaly':['warn','⛔ 安全护栏拦截：固定画面仍有异常，拒绝报正常'],
  'report-current-surface-still-hot':['warn','⛔ 安全护栏拦截：目标表面仍高温，不能结案'],
  'report-missing-spaced-observations':['warn','⛔ 安全护栏拦截：缺少间隔 2 秒的有效复核对'],
  'report-target-surface-not-observable':['warn','⛔ 安全护栏拦截：当前视角看不到目标表面'],
  'report-surface-warming':['warn','⛔ 安全护栏拦截：目标温度仍在上升（疑似复燃）'],
  'commander-normal-conflict-with-rgb-anomaly':['err','⚠️ 指挥官两次判正常但与监控异常冲突，已安全中止为未确认'],
  'delegate-suppress-cold-target-retriage':['warn','近距观测未见异常，已暂停喷射并提交指挥官二次复核'],
  'delegate-suppress-cold-target-conflict':['warn','复核后近距观测仍与处置指令冲突，本回合未喷射，以未确认结束'],
  'handoff-to-gc-gru':['ok','✅ 已将目标移交本地 GC-GRU 毫秒级闭环执行'],
  'normal-clearance-handed-off':['ok','✅ 已交由本地补满 12 秒正常观察窗并复核结案'],
  'commander-inspection-budget':['warn','⚠️ 指挥官近距核查次数已达上限'],
  'stale-or-unknown-candidate':['warn','⚠️ 候选点因延迟过期，需要重定位'],
  'proposal-too-old-reobserve-before-execution':['warn','⚠️ 提议已过期，已丢弃并重新采样'],
  'operator-stop':['warn','⏹ 已由人工中止'],
  'operator-stop-before-next-task':['warn','⏹ 人工中止，未执行下一动作'],
  'world-ended-before-tool-execution':['err','⏱ 仿真已到 120 秒时限，返回动作未能执行'],
  'episode-ended':['err','⏱ 仿真已结束'],
};

function describeRole(t){
  const r=t.reply;
  if(t.preview)return ['sentinel','输入核对预览'];
  if(r?.error)return ['error','请求异常'];
  if(r?.action?.directive)return ['cloud',`云端 MLLM 指挥官 · ${r.responseModel??'MLLM'}`];
  if(r?.variant||r?.localPolicy)return ['local',`本地执行器 · ${r.variant??'GC-GRU'}`];
  if(r?.responseModel)return ['cloud',`云端大模型 · ${r.responseModel}`];
  return ['sentinel',t.status||'准备中'];
}

function describeDecision(t){
  const r=t.reply;
  if(t.preview)return ['当前输入快照预览（未调用模型）','你可以检查下方三路同步图像与公开状态，确认模型实际能看到哪些信息。'];
  if(!r)return ['正在等待模型决策…','仿真按当前倍速推进，收到返回后将自动展示具体意图与执行结果。'];
  if(r.error)return ['本轮决策请求失败',`原因：${r.error}`];
  const a=r.action;
  if(!a)return ['收到响应，但未解析出合法动作','请在下方「开发者审计与原始 JSON」查看原始返回内容。'];
  const executionReason=t.execution?.result?.reason;
  if(executionReason==='delegate-suppress-cold-target-retriage'||executionReason==='delegate-suppress-cold-target-conflict'){
   const target=a.target??t.visualLocalization?.target;
   return [`近距复核「${targetName(target)}」`,reasonMap[executionReason][1]];
  }
  if(a.directive==='delegate_suppress_visual'){
   const point=a.point.map(v=>v.toFixed(3)).join(', '),anchor=t.visualLocalization?.anchor;
   return ['指挥官视觉定位',anchor?
    `${a.sensor} 像素 [${point}] → 3D 坐标 [${anchor.map(v=>v.toFixed(3)).join(', ')}] m，已注册临时目标 visual_target_1。`:
    `正在核验 ${a.sensor} 像素 [${point}] 对应的表面深度。`];
  }
  if(a.directive==='delegate_suppress')return [`移交本地执行器处置「${targetName(a.target)}」`,`云端指挥官判定「${targetName(a.target)}」存在异常火情，后续到位、灭火、补枪与热像复核交给毫秒级本地 GC-GRU 闭环完成。`];
  if(a.directive==='inspect_target')return [`派机器狗近距核查「${targetName(a.target)}」`,`云端指挥官发现「${targetName(a.target)}」疑似异常，先派机器狗携带机载热像抵近采图再定性。`];
  if(a.directive==='normal_clearance')return [`语义判定「${targetName(a.target)}」为正常（不喷射）`,'云端指挥官判断画面为正常活动或正常热源，禁止浪费灭火剂，交由本地补满 12 秒正常观察窗后结案。'];
  if(a.type==='suppressAndVerify')return [`对「${targetName(a.target)}」处置 ${a.duration} 秒并留守复核 ${a.verifySeconds} 秒`,'本地执行器自动导航到作业位、执行抽象灭火，并原地间隔采样验证是否彻底降温或复燃。'];
  if(a.type==='survey')return [`近距巡查「${(a.targets??[]).map(targetName).join(' → ')}」`,'本地执行器依次前往指定目标的可达观察位，采集同步三路画面供下一步判断。'];
  if(a.type==='moveTo')return ['移动到新的观察 / 作业候选位','根据当前最新可达几何候选点调整机载视角，绕开遮挡获取更清晰证据。'];
  if(a.type==='visualMove')return ['按图像像素选点移动','将选中的画面像素反投影到地面可达落脚点并调整视角。'];
  if(a.type==='wait')return [`原地观察等待 ${a.duration} 秒`,'保持当前位置采集间隔观测，等待余热冷却或满足 12 秒正常观察窗要求。'];
  if(a.type==='suppress')return [`对「${targetName(a.target)}」执行 ${a.duration} 秒处置`,'执行单步抽象灭火动作，具体效果仍需依据后续热像和 RGB 画面判断。'];
  if(a.type==='report')return [`提交最终结论：${conclusions[a.conclusion]??a.conclusion}`,'提交前会由本地公开证据安全护栏复核，防止在未凉透或画面异常时误报安全。'];
  return [`执行动作：${a.type}`,'详见下方原始 JSON 与执行回执。'];
}

function describeExecution(t){
  if(t.preview)return ['','仅预览输入，未触发任何机器人动作'];
  const ex=t.execution;
  if(!ex){
    if(t.reply?.error)return ['err','本轮请求失败，未执行动作'];
    return ['',t.reply?.ok?'已收到决策，准备交给本地执行器…':'尚未执行动作'];
  }
  if(ex.status==='执行中'){
    const sec=ex.task?.elapsedTicks!=null?`（已执行 ${(ex.task.elapsedTicks*.05).toFixed(1)} s）`:'';
    return ['','⏳ 本地执行器正在运行中'+sec];
  }
  const reason=ex.result?.reason;
  if(reason&&reasonMap[reason])return reasonMap[reason];
  if(ex.result?.ok===true)return ['ok',`✅ 执行完成（${reason??'ok'}）`];
  if(ex.result?.ok===false)return ['warn',`⚠️ 未通过或中止（${reason??'failed'}）`];
  return ['','执行状态已更新'];
}

function formatTiming(t){
  const r=t.reply;
  if(!r)return t.preview?'预览':'等待中';
  const parts=[];
  if(Number.isFinite(r.latencyMs))parts.push(r.latencyMs>=1000?`${(r.latencyMs/1000).toFixed(2)} s`:`${r.latencyMs.toFixed(1)} ms`);
  if(Number.isFinite(r.confidence))parts.push(`置信度 ${(r.confidence*100).toFixed(0)}%`);
  if(r.usage?.total_tokens)parts.push(`${r.usage.total_tokens} tok`);
  return parts.join(' · ')||'—';
}

export function createObserver(){
 const turns=[];let selected=-1,currentStage='待机',startedAt=0;
 function stage(text){currentStage=text;if($('observer-stage'))$('observer-stage').textContent=text;}
 function renderTimeline(){
  const list=$('decision-timeline');if(!list)return;
  const items=turns.map((t,idx)=>({t,idx})).filter(({t})=>!t.preview);
  if(!items.length){list.innerHTML='<li class="timeline-empty">运行后将按时间顺序列出每一步的角色、意图与结果</li>';return;}
  list.replaceChildren(...items.map(({t,idx})=>{
   const li=document.createElement('li');
   li.className='timeline-item'+(idx===selected?' active':'');
   const [roleKind]=describeRole(t);
   const [title]=describeDecision(t);
   const dotColor=roleKind==='cloud'?'var(--cloud)':roleKind==='local'?'var(--accent)':roleKind==='error'?'var(--rose)':'var(--sky)';
   li.innerHTML=`<span class="timeline-left"><i class="dot" style="background:${dotColor};margin:0;flex:none"></i><span class="timeline-text">${t.label} · ${title}</span></span><span class="timeline-time">t=${t.input.packets[0].simTime.toFixed(1)}s</span>`;
   li.onclick=()=>{selected=idx;if($('follow-turn'))$('follow-turn').checked=selected===turns.length-1;render();};
   return li;
  }));
 }
 function render(){
  const t=turns[selected];if(!t)return;
  $('turn-select').value=String(selected);$('previous-turn').disabled=selected<=0;$('next-turn').disabled=selected>=turns.length-1;
  const [roleKind,roleLabel]=describeRole(t);
  const [title,detail]=describeDecision(t);
  const [tone,resultText]=describeExecution(t);
  if($('turn-role')){$('turn-role').textContent=roleLabel;$('turn-role').dataset.role=roleKind;}
  if($('turn-timing'))$('turn-timing').textContent=formatTiming(t);
  if($('explain-title'))$('explain-title').textContent=title;
  if($('explain-detail'))$('explain-detail').textContent=detail;
  if($('explain-result')){$('explain-result').textContent=resultText;$('explain-result').dataset.tone=tone;}
  $('turn-summary').textContent=`${t.label} · ${t.status} · 采集 t=${t.input.packets[0].simTime.toFixed(2)} s → 决策 t=${t.input.proprioception.simTime.toFixed(2)} s`;
  const r=t.reply;$('turn-meta').textContent=r?`${r.responseModel??r.variant??'模型'} · ${Number.isFinite(r.latencyMs)?r.latencyMs.toFixed(1):'—'} ms · ${r.usage?.total_tokens??'—'} tokens · ${r.callId??'本地推理'}`:'尚未取得模型返回';
  if(r?.error)$('turn-meta').textContent+=' · 请求失败：'+r.error;
  for(const p of t.input.packets){const prefix=prefixes[p.sensorId],img=$(prefix+'-image');if(p.valid)img.src=p.image;else img.removeAttribute('src');$(prefix+'-caption').textContent=`${names[p.sensorId]} · ${p.valid?'t='+p.simTime.toFixed(2)+' s':'缺帧，无图片'}`;}
  const p=t.input.proprioception;$('input-summary').textContent=`有效画面：${t.input.packets.filter(p=>p.valid).length}/3 路   |   剩余资源：${p.resources.toFixed(1)}\n机器狗位置：(${p.robot.map(v=>v.toFixed(2)).join(', ')}) m   |   公开历史：${t.input.history.length} 条\n图像帧龄：${t.input.packets.map(p=>p.ageSeconds.toFixed(2)).join(' / ')} s（不含任何隐藏真值）`;
  const q=t.inspection;$('system-prompt').textContent=q?.systemPrompt??'等待模型响应后回填核对详情';$('input-json').textContent=q?pretty(JSON.parse(q.metadataText)):'等待模型响应后回填核对详情';
  $('request-meta').textContent=q?pretty({model:q.model,parameters:q.parameters,requestSha256:q.requestSha256,attachments:q.attachments}):'尚无请求';
  $('model-output').textContent=r?.outputText??(r?.error?`请求失败：${r.error}`:t.preview?'仅预览输入，未调用模型':'等待模型响应');
  $('execution-output').textContent=t.execution?pretty(t.execution):t.preview?'仅预览，未执行动作':r?.ok?'已返回动作，等待执行':'尚未执行';
  renderTimeline();
 }
 function update(t){const i=turns.indexOf(t);const option=$('turn-select').options[i];if(option)option.textContent=`${t.label} · ${t.status}`;if($('follow-turn').checked)selected=turns.length-1;if(i===selected||$('follow-turn').checked)render();else renderTimeline();}
 function begin(input,{preview=false}={}){const t={input:structuredClone(input),preview,label:preview?'输入预览':`第 ${turns.filter(x=>!x.preview).length+1} 步`,status:preview?'核对输入':'准备请求',inspection:null,reply:null,execution:null};turns.push(t);const option=document.createElement('option');option.value=String(turns.length-1);option.textContent=t.label;if(turns.length===1)$('turn-select').replaceChildren();$('turn-select').append(option);if($('follow-turn').checked||selected<0)selected=turns.length-1;update(t);return t;}
 function reset(){
  turns.length=0;selected=-1;
  $('turn-select').replaceChildren(new Option('尚无决策记录',''));
  $('turn-summary').textContent='准备就绪';
  $('turn-meta').textContent='';
  if($('turn-role')){$('turn-role').textContent='待机';$('turn-role').dataset.role='sentinel';}
  if($('turn-timing'))$('turn-timing').textContent='—';
  if($('explain-title'))$('explain-title').textContent='点击左上角「运行闭环」开始演示';
  if($('explain-detail'))$('explain-detail').textContent='系统会先由固定监控 RGB 哨兵检测异常，再按需唤醒云端 MLLM 指挥官定性目标，随后移交毫秒级本地 GC-GRU 完成灭火与热像复核。';
  if($('explain-result')){$('explain-result').textContent='尚未执行动作';$('explain-result').dataset.tone='';}
  for(const id of ['system-prompt','input-json','request-meta','input-summary','model-output','execution-output'])$(id).textContent='尚无数据';
  for(const prefix of Object.values(prefixes)){$(prefix+'-image').removeAttribute('src');$(prefix+'-caption').textContent='尚未采集';}
  $('previous-turn').disabled=true;$('next-turn').disabled=true;
  renderTimeline();
  stage('待机');
 }
 $('turn-select').onchange=()=>{selected=Number($('turn-select').value);$('follow-turn').checked=selected===turns.length-1;render();};
 for(const [id,delta] of [['previous-turn',-1],['next-turn',1]])$(id).onclick=()=>{selected=Math.max(0,Math.min(turns.length-1,selected+delta));$('follow-turn').checked=selected===turns.length-1;render();};
 $('follow-turn').onchange=()=>{if($('follow-turn').checked&&turns.length){selected=turns.length-1;render();}};
 const show=(src,title)=>{if(!src)return;$('expanded-image').src=src;$('image-title').textContent=title;$('image-dialog').showModal();};
 document.querySelectorAll('[data-zoom]').forEach(button=>button.onclick=()=>show($('live-'+button.dataset.zoom).toDataURL('image/png'),button.getAttribute('aria-label')+' · 当前画面快照'));
 for(const prefix of Object.values(prefixes))$(prefix+'-image').onclick=()=>show($(prefix+'-image').getAttribute('src'),$(prefix+'-caption').textContent);
 $('close-image').onclick=()=>$('image-dialog').close();
 setInterval(()=>{if(currentStage==='等待模型响应')$('observer-stage').textContent=`等待模型响应 · ${((performance.now()-startedAt)/1000).toFixed(0)} s`;},500);
 reset();
 return {stage,reset,begin,inspect(t,inspection){t.inspection=inspection;t.status=t.preview?'未调用模型':'等待响应';startedAt=performance.now();update(t);},reply(t,reply){t.reply=reply;t.inspection=reply.inspection??t.inspection;t.status=reply.ok?'返回动作':'请求失败';update(t);},executing(t,action,source){t.status='执行动作';t.execution={source,action,status:'执行中'};update(t);},taskProgress(t,task){if(!t||!task)return;t.status=`执行中 · ${((task.elapsedTicks??0)*.05).toFixed(1)} s`;t.execution={...(t.execution??{}),task:structuredClone(task),status:'执行中'};update(t);},executed(t,result){t.status='已完成';t.execution={...t.execution,status:'已完成',result:structuredClone(result)};update(t);},error(t,message){t.status='检查失败';t.reply={ok:false,error:message};update(t);},get count(){return turns.length;}};
}

const NAV_RECEIPT_ZH={
 arrived:'已到达目标落脚点，继续环视扩展地图',
 'turned-in-place':'已完成原地转向扫描',
 'depth-out-of-range':'所选像素超出深度有效量程，触发重规划',
 'not-floor':'所选像素不是可行地面，触发重规划',
 'unreachable-checkpoint':'所选位置在当前在线地图暂不可达，触发重规划',
 'invalid-point-format':'坐标格式无效，触发重规划',
 'fire-mapped-need-closer-approach':'火源已入图但附近尚无作业点，由 MLLM 引导继续靠近',
 'work-pose-blocked':'前往作业点受阻，交回 MLLM 重新选路',
};
export function appendNavEvent(list,time,text){
 const entry=document.createElement('li');
 const ts=`${time.toFixed(2)} s`;
 if(typeof text==='string'&&text.includes(' · ')){
  const split=text.lastIndexOf(' · ');
  const thought=text.slice(0,split).trim(),cmd=text.slice(split+3).trim();
  entry.className='nav-event nav-event-thought';
  const head=document.createElement('div');head.className='nav-event-head';
  const badge=document.createElement('span');badge.className='nav-badge nav-badge-mllm';badge.textContent='MLLM 思考';
  const stamp=document.createElement('span');stamp.className='nav-stamp';stamp.textContent=ts;
  const action=document.createElement('code');action.className='nav-cmd';action.textContent=cmd;
  head.append(badge,stamp,action);
  const body=document.createElement('p');body.className='nav-thought-text';body.textContent=thought;
  entry.append(head,body);
 }else if(typeof text==='string'&&text.includes('写入在线地图')){
  entry.className='nav-event nav-event-handoff';
  const head=document.createElement('div');head.className='nav-event-head';
  const badge=document.createElement('span');badge.className='nav-badge nav-badge-handoff';badge.textContent='本地接管灭火';
  const stamp=document.createElement('span');stamp.className='nav-stamp';stamp.textContent=ts;
  head.append(badge,stamp);
  const body=document.createElement('p');body.className='nav-thought-text';body.textContent=text;
  entry.append(head,body);
 }else{
  entry.className='nav-event nav-event-receipt';
  entry.textContent=`${ts} · ${NAV_RECEIPT_ZH[text]??text}`;
 }
 list.append(entry);
}
