import { useSyncExternalStore } from 'react'
import { roomFireService as fire } from '../services/room-fire/roomFireService'
import { useAppStore } from '../store/useAppStore'

export function RoomFireControls(){
 const s=useSyncExternalStore(fire.subscribe,fire.snapshot),setFirstPerson=useAppStore(x=>x.setRobotFirstPerson)
 const focus=(view:string)=>{setFirstPerson(false);fire.focus(view)}
 return <div className="fire-playback-controls" role="toolbar" aria-label="新版火场与 RGB 识别">
  <strong>Houdini 室内火场</strong>
  <button disabled={s.phase==='loading'} onClick={()=>{setFirstPerson(false);void fire.load()}}>{s.phase==='loading'?`加载 ${Math.round(s.progress*100)}%`:s.phase==='ready'?'重新加载火场':'加载新版火场'}</button>
  <button disabled={s.phase!=='ready'} onClick={()=>{if(s.time>=24)fire.seek(0);fire.patch({playing:!s.playing})}}>{s.playing?'暂停火焰':'播放火焰'}</button>
  <button disabled={s.phase!=='ready'} onClick={()=>{fire.seek(0);fire.patch({playing:true})}}>从起火开始</button>
  <input aria-label="火场时间" type="range" min="0" max="24" step=".05" value={s.time} disabled={s.phase!=='ready'} onChange={e=>fire.seek(Number(e.target.value))} style={{width:140}}/>
  <small>{s.time.toFixed(1)} / 24 秒</small>
  <label><input type="checkbox" checked={s.visible} onChange={e=>{fire.invalidate();fire.patch({visible:e.target.checked})}}/>烟火</label>
  <label><input type="checkbox" checked={s.char} onChange={e=>{fire.invalidate();fire.patch({char:e.target.checked})}}/>碳化</label>
  <button disabled={s.phase!=='ready'} onClick={()=>focus('wide')}>火场全景</button>
  <button disabled={s.phase!=='ready'} onClick={()=>focus('table')}>桌椅</button>
  <button disabled={s.phase!=='ready'} onClick={()=>focus('cabinet')}>柜体</button>
  <button disabled={s.phase!=='ready'} onClick={()=>fire.toggleVision()}>{s.recognizing?'停止 RGB 识别':'连续 RGB 识别'}</button>
  <button disabled={s.phase!=='ready'||!s.visible} onClick={()=>fire.beginMapping()}>开始定位（暂停火场）</button>
  {(s.mapping||s.mapViews>0)&&<button onClick={()=>fire.clearMap()}>清空位置记录</button>}
  <small role={s.error?'alert':undefined}>{s.error??(s.phase==='ready'?'场景耦合离线三维烟火 · 固定几何 · 材料为假设':'加载配套 office_01 场景；保留已有场景库')}</small>
  {s.recognizing&&<small>{s.visionText}</small>}
 </div>
}
export function FireVisionPreview(){
 const s=useSyncExternalStore(fire.subscribe,fire.snapshot)
 if(!s.recognizing)return null
 return <div style={{position:'absolute',right:12,top:12,width:'min(480px,48%)',zIndex:12,background:'#101824',border:'1px solid #527ba2',color:'white',pointerEvents:'none'}}>
  <div style={{padding:'6px 10px',fontSize:12}}>RGB 火焰识别 · 与对应图像同步显示（有延迟）<br/>{s.visionText}</div>
  {s.visionImage&&<img alt="连续 RGB 火焰识别结果" src={s.visionImage} style={{display:'block',width:'100%'}}/>}
 </div>
}

export function FireLocationMap(){
 const s=useSyncExternalStore(fire.subscribe,fire.snapshot)
 if(!s.mapping&&s.mapViews===0)return null
 const locations=s.mapLocations,all=[...locations.map(p=>p.position),...(s.mapCamera?[s.mapCamera]:[])]
 const xs=all.map(p=>p[0]),zs=all.map(p=>p[2])
 const cx=xs.length?(Math.min(...xs)+Math.max(...xs))/2:0,cz=zs.length?(Math.min(...zs)+Math.max(...zs))/2:0
 const span=Math.max(4,...xs.map(x=>Math.abs(x-cx)*2+3),...zs.map(z=>Math.abs(z-cz)*2+3))
 const x=(v:number)=>140+(v-cx)*260/span,z=(v:number)=>110+(v-cz)*200/span
 const download=()=>{
  const blob=new Blob([JSON.stringify(fire.exportMap(),null,2)],{type:'application/json'})
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`fire-locations-${s.time.toFixed(2)}s.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 return <section aria-label="多视角火情位置" style={{position:'absolute',left:12,bottom:55,width:300,maxHeight:'65%',overflowY:'auto',zIndex:13,background:'#101824ee',border:'1px solid #708cab',color:'white',padding:10,fontSize:12}}>
  <strong>火焰在哪里？</strong>
  <p>{s.time.toFixed(2)} 秒静态火场 · {s.mapViews} 个位置 · {locations.length} 个候选</p>
  <p role="status">{s.mapMessage}</p>
  <p>先看向同一片火焰，再横向移动；系统自动采集。证据足够时，主画面出现橙色虚线候选。原地转头不能确定距离。</p>
  <details><summary>俯视图与坐标证据</summary>
  <svg viewBox="0 0 280 220" role="img" aria-label="火情位置俯视示意，非可通行地图" style={{width:'100%',background:'#182433'}}>
   <path d="M 10 110 H 270 M 140 10 V 210" stroke="#415366"/>
   <text x="250" y="104" fill="#bccbd8">X</text><text x="147" y="208" fill="#bccbd8">Z</text>
   {locations.map(p=><g key={p.id}>
    <ellipse cx={x(p.position[0])} cy={z(p.position[2])} rx={p.radius*260/span} ry={p.radius*200/span} fill="#ffb55a22" stroke="#ffb55a" strokeDasharray="4 3"/>
    <circle cx={x(p.position[0])} cy={z(p.position[2])} r="4" fill="#ffb55a"/>
    <text x={x(p.position[0])+6} y={z(p.position[2])-5} fill="#ffe0b7">F{p.id}</text>
   </g>)}
   {s.mapCamera&&<circle cx={x(s.mapCamera[0])} cy={z(s.mapCamera[2])} r="5" fill="#64caff"/>}
  </svg>
  <p>蓝点：当前相机。虚线：位置不确定范围估计。无障碍物信息，不能用于直接导航。</p>
  {locations.map(p=><p key={p.id}>F{p.id} · XYZ ({p.position.map(v=>v.toFixed(2)).join(', ')}) m<br/>{p.views} 视角 · 范围约 {p.radius.toFixed(2)} m · 历史观察候选</p>)}
  <p>保持看向同一区域并平移；原地转头不能定位。恢复火场播放或拖动时间会清空记录。</p>
  <button disabled={!s.mapViews} onClick={download}>导出坐标与观察证据</button>
  </details>
 </section>
}
