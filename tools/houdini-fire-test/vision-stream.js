// RGB capture -> one in-flight request -> matched RGB/prediction display.
// No scene state or label pass is supplied to the detector.
export function installRgbStream(study,canvas,panel,status,isBusy,hooks={}){
 const {app}=study.runtime;
 const controls=document.createElement('div');
 controls.innerHTML='<button id="vision-stream">开始连续识别</button><button id="vision-replay">从起火开始播放</button><button id="vision-single">识别当前 RGB</button><button id="vision-clear">清除识别预览</button><p class="note">大画面始终是可操作的三维场景；右下角小窗显示有延迟的 RGB 识别结果，蓝色为预测火焰。</p>';
 panel.prepend(controls);
 const toggle=controls.querySelector('#vision-stream'),single=controls.querySelector('#vision-single');
 const preview=document.createElement('img');preview.alt='RGB 连续火焰识别';
 preview.style.cssText='position:absolute;right:12px;bottom:12px;width:400px;max-width:40%;height:auto;pointer-events:none;display:none;border:2px solid #527ba2;z-index:11';
 const stage=document.querySelector('#stage');stage.style.position='relative';stage.append(preview);
 const buffer=document.createElement('canvas');buffer.width=640;buffer.height=360;
 const ctx=buffer.getContext('2d');
 let active=false,inFlight=false,generation=0,sequence=0,controller=null,timer=null;
 let samples=[],started=0,discarded=0,errors=0,displayed=0;
 const percentile=(a,p)=>{const s=[...a].sort((x,y)=>x-y);return s.length?s[Math.min(s.length-1,Math.floor(p*(s.length-1)))]:0;};
 function summary(){
  const seconds=(performance.now()-started)/1000,latencies=samples.map(s=>s.latencyMs);
  return {version:1,source:'GS canvas RGB only',input:[640,360],display:'Matched captured RGB and predicted mask; delayed video',
   capturedFrames:sequence,displayedFrames:displayed,statisticsWindowFrames:samples.length,discardedFrames:discarded,errors,durationSeconds:seconds,
   displayedFps:displayed/Math.max(.001,seconds),medianLatencyMs:percentile(latencies,.5),p95LatencyMs:percentile(latencies,.95),
   latencyScope:'RGB capture, JPEG encoding, HTTP, inference and image decoding; excludes final screen compositor',maxInFlight:1,samples};
 }
 async function save(){if(samples.length)try{await fetch('/stream-report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(summary())});}catch(e){console.warn('Stream statistics were not saved',e);}}
 function stop(message='连续识别已停止；三维场景仍可操作。'){
  const wasActive=active;active=false;generation++;clearTimeout(timer);preview.style.display='none';toggle.textContent='开始连续识别';
  if(wasActive){const s=summary();status.textContent=`${message} 显示 ${s.displayedFrames} 帧 · 平均 ${s.displayedFps.toFixed(1)} 帧/秒 · 延迟中位数 ${Math.round(s.medianLatencyMs)} ms。`;void save();}
 }
 function invalidate(){generation++;preview.style.display='none';if(!active)status.textContent='画面已改变，可重新识别当前 RGB。';}
 // A camera or timeline jump must not resurrect an older request's image.
 canvas.addEventListener('pointerdown',invalidate);canvas.addEventListener('keydown',invalidate);
 const aside=document.querySelector('aside');
 aside.addEventListener('input',e=>{if(!controls.contains(e.target))invalidate();});
 aside.addEventListener('change',e=>{if(!controls.contains(e.target))invalidate();});
 aside.addEventListener('click',e=>{if(!panel.contains(e.target))invalidate();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop('页面进入后台，连续识别已停止。');});
 window.addEventListener('pagehide',()=>{active=false;clearTimeout(timer);controller?.abort();});
 const capture=()=>new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{app.off('postrender',take);reject(Error('等待 RGB 渲染超时'));},5000);
  function take(){clearTimeout(timeout);const capturedAt=performance.now();ctx.drawImage(canvas,0,0,640,360);
   resolve({rgb:buffer.toDataURL('image/jpeg',.92),capturedAt,sourceTime:Number(document.querySelector('#time').value),view:document.querySelector('#view').value,mapping:hooks.capture?.()});}
  app.once('postrender',take);app.renderNextFrame=true;
 });
 async function detect(once=false){
  if(inFlight||isBusy())return;
  inFlight=true;single.disabled=true;const version=generation,id=++sequence;
  controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),20000);
  try{
   const frame=await capture();
   const response=await fetch('/infer',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
    body:JSON.stringify({rgb:frame.rgb,includeRegions:!!frame.mapping})});
   if(!response.ok)throw Error(`推理服务返回 ${response.status}`);
   const result=await response.json();if(once||active)await hooks.result?.(frame.mapping,result);
   const decoded=new Image();decoded.src=result.image;await decoded.decode();
   if(version!==generation||(!once&&!active)){discarded++;return;}
   const latencyMs=performance.now()-frame.capturedAt;
   preview.src=result.image;preview.style.display='block';
   const row={sequence:id,elapsedMs:performance.now()-started,sourceTime:frame.sourceTime,view:frame.view,latencyMs,inferenceMs:result.inferenceMs,regions:result.regionCount};
   samples.push(row);displayed++;if(samples.length>600)samples.shift();
   const recent=samples.slice(-30),span=(recent.at(-1).elapsedMs-recent[0].elapsedMs)/1000;
   const fps=span>0?(recent.length-1)/span:0;
   status.textContent=`${once?'当前帧':'连续识别'} · ${result.regionCount} 个预测区域 · 已显示 ${displayed} 帧 · ${fps.toFixed(1)} 帧/秒\n取图到结果就绪 ${Math.round(latencyMs)} ms · 模型 ${Math.round(result.inferenceMs)} ms\n右下小窗：蓝色为预测，有推理延迟。大画面：实时三维场景。`;
  }catch(e){errors++;preview.style.display='none';if(version===generation){stop();status.textContent='识别停止：'+e.message;}}
  finally{clearTimeout(timeout);controller=null;inFlight=false;single.disabled=false;}
 }
 async function loop(){
  if(!active)return;
  await detect();
  // Backpressure: no queued video frames, capture again only after completion.
  if(active)timer=setTimeout(loop,30);
 }
 toggle.onclick=()=>{
  if(active){stop();return;}
  if(isBusy()||inFlight)return;
  active=true;generation++;samples=[];sequence=0;displayed=0;discarded=0;errors=0;started=performance.now();
  toggle.textContent='停止连续识别';status.textContent='正在连接 RGB 识别流…首次运行需要加载模型。';void loop();
 };
 single.onclick=async()=>{if(inFlight||isBusy())return;stop();study.stop();started=performance.now();samples=[];sequence=0;displayed=0;await detect(true);};
 controls.querySelector('#vision-clear').onclick=()=>{stop();preview.style.display='none';};
 controls.querySelector('#vision-replay').onclick=()=>{if(isBusy())return;invalidate();study.stop();study.seek(0);study.play();};
 return {stop,start:()=>{if(!active)toggle.onclick();return active;}};
}
