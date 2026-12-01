import {FireLocalizer} from '../../src/services/room-fire/fireLocalization.ts';
import {FireLocationOverlay} from '../../src/features/gaussian-viewer/room-fire/FireLocationOverlay.ts';

// Research preview adapter; the triangulation implementation is shared with the app.
export function installFireMapping(study,canvas,panel,startStream){
 const localizer=new FireLocalizer(),overlay=new FireLocationOverlay(canvas);let active=false,epoch=0,frozen=0;
 const box=document.createElement('section');
 box.innerHTML='<hr><b>火焰在哪里？</b><p class="note">① 先看向一片火焰。<br>② 点击下方按钮固定火场。<br>③ 平移相机，系统自动采集；有足够证据后在主画面标出橙色虚线。</p><button data-start>开始定位（暂停火场）</button><button data-clear>结束并清空</button><p data-status class="note">尚未开始。单张 RGB 能识别火焰，但不能确定距离。</p><details><summary>俯视图与坐标证据</summary><canvas data-map width="232" height="190" style="width:232px;height:190px"></canvas><p data-points class="note"></p><button data-export>导出证据</button><p class="note">蓝点为采集位置，橙圈为候选范围。不是障碍物地图。候选投影不处理遮挡，也不等于物体归属。恢复播放或修改外观会清空。</p></details>';
 panel.prepend(box);const status=box.querySelector('[data-status]'),points=box.querySelector('[data-points]'),map=box.querySelector('[data-map]'),ctx=map.getContext('2d');
 const cameraSnapshot=()=>{const camera=study.runtime.cameraEntity;return {world:Array.from(camera.getWorldTransform().data),projection:Array.from(camera.camera.projectionMatrix.data),width:640,height:360,content:{x:0,y:0,width:640,height:360}};};
 const updateOverlay=()=>overlay.update(cameraSnapshot(),localizer.locations,`火场已暂停 · ${localizer.views} 个观察位置\n${status.textContent}\n虚线是候选投影，不表示遮挡关系。`,active);
 study.runtime.app.on('postrender',updateOverlay);
 window.addEventListener('pagehide',()=>{study.runtime.app.off('postrender',updateOverlay);overlay.dispose();},{once:true});
 function draw(){
  points.textContent=localizer.locations.map(p=>`F${p.id} · XYZ (${p.position.map(v=>v.toFixed(2)).join(', ')}) m · ${p.views} 视角 · 范围约 ${p.radius.toFixed(2)} m`).join('\n');
  points.style.whiteSpace='pre-line';const evidence=localizer.export(),origins=evidence.observations.map(v=>v.origin),all=[...origins,...localizer.locations.map(p=>p.position)];
  ctx.fillStyle='#182433';ctx.fillRect(0,0,232,190);if(!all.length)return;
  const xs=all.map(p=>p[0]),zs=all.map(p=>p[2]),cx=(Math.min(...xs)+Math.max(...xs))/2,cz=(Math.min(...zs)+Math.max(...zs))/2;
  const span=Math.max(4,Math.max(...xs)-Math.min(...xs)+3,Math.max(...zs)-Math.min(...zs)+3),scale=170/span;
  const xy=p=>[116+(p[0]-cx)*scale,95+(p[2]-cz)*scale];ctx.fillStyle='#64caff';
  for(const o of origins){ctx.beginPath();ctx.arc(...xy(o),3,0,Math.PI*2);ctx.fill();}
  for(const p of localizer.locations){ctx.strokeStyle='#ffb55a';ctx.setLineDash([4,3]);ctx.beginPath();ctx.arc(...xy(p.position),p.radius*scale,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#ffb55a';ctx.fillText(`F${p.id}`,xy(p.position)[0]+4,xy(p.position)[1]-3);}
 }
 function clear(){active=false;epoch++;localizer.reset();overlay.hide();status.textContent='记录已清空；点击“开始定位”重新采集。';draw();}
 box.querySelector('[data-start]').onclick=()=>{study.stop();clear();active=true;frozen=Number(document.querySelector('#time').value)*24;status.textContent=`已暂停在 ${frozen.toFixed(2)} 秒；开始平移观察。`;if(!startStream()){clear();status.textContent='上一项识别或导出尚未结束，请稍后再次开始定位。';}};
 box.querySelector('[data-clear]').onclick=clear;
 box.querySelector('[data-export]').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(localizer.export(),null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='fire-location-evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 for(const id of ['time','emission','smoke','mode','look-grade','depth','light','shadow','damage-mode'])document.getElementById(id)?.addEventListener('input',clear);
 for(const id of ['play','reset','damage-start','damage-middle','damage-end','vision-replay'])document.getElementById(id)?.addEventListener('click',clear);
 return {
  capture(){
   if(!active)return null;const time=Number(document.querySelector('#time').value)*24;
   if(Math.abs(time-frozen)>.01){clear();return null;}
   const camera=study.runtime.cameraEntity;
   return {epoch,time,capturedAt:performance.now(),surfaceRead:study.runtime.depthCapture.observationDepth(),camera:{world:Array.from(camera.getWorldTransform().data),projection:Array.from(camera.camera.projectionMatrix.data),width:640,height:360,content:{x:0,y:0,width:640,height:360}}};
  },
  async result(frame,result){
   if(!active||!frame||epoch!==frame.epoch)return;
   const surface=await frame.surfaceRead;if(!active||epoch!==frame.epoch)return;
   if(Math.abs(Number(document.querySelector('#time').value)*24-frozen)>.01){clear();return;}
   if(!Array.isArray(result.regions)){status.textContent='推理服务未提供区域轮廓';return;}
   if(!surface||!surface.cameraWorld.every((v,i)=>Math.abs(v-frame.camera.world[i])<1e-4)){status.textContent='本帧缺少同步 GS 遮挡深度，暂不加入定位';return;}
   localizer.observe({...frame,regions:result.regions,surfaceDepth:surface});status.textContent=`${localizer.views} 个位置 · ${localizer.locations.length} 个候选。${localizer.lastMessage}`;draw();
  }
 };
}
