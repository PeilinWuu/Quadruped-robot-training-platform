import * as pc from 'playcanvas';
import {installRgbStream} from './vision-stream.js';
import {installFireMapping} from './fire-mapping.js';

// Dataset rendering is application code, operated through the visible export UI.
// Each trajectory belongs entirely to one split. Same-room pilot, not new-room validation.
export function installVisionCapture(study,canvas){
 const {runtime,volume}=study,app=runtime.app,camera=runtime.cameraEntity;
 const panel=document.createElement('section');panel.innerHTML='<hr><b>RGB 火焰识别</b><p id="vision-status" class="note" style="white-space:pre-line"></p><a href="/vision/result/index.html" target="_blank">查看留出视角识别结果</a><details id="vision-data"><summary>训练数据采集</summary><p class="note">导出 RGB 与独立火焰贡献标签，按相机轨迹划分训练和测试。</p><button id="vision-probe">检查 3 张标签</button><button id="vision-export">导出多视角数据</button></details>';
 document.querySelector('aside').prepend(panel);
 const status=panel.querySelector('#vision-status');
 const extra=document.createElement('button');extra.textContent='补充柜体视角';panel.querySelector('#vision-data').append(extra);extra.onclick=()=>run('cabinet');
 let busy=false;
 const hooks={};const stream=installRgbStream(study,canvas,panel,status,()=>busy,hooks);
 if(volume.meta.gsNative?.roomFire)Object.assign(hooks,installFireMapping(study,canvas,panel,()=>stream.start()));
 const mesh=new pc.Mesh(app.graphicsDevice);mesh.setPositions([-1,-1,0,1,-1,0,1,1,0,-1,1,0]);mesh.setIndices([0,1,2,0,2,3]);mesh.update();
 const black=new pc.ShaderMaterial({uniqueName:'vision-label-background',attributes:{aPosition:pc.SEMANTIC_POSITION},vertexGLSL:'attribute vec3 aPosition;void main(){gl_Position=vec4(aPosition,1.);}',fragmentGLSL:'precision highp float;void main(){gl_FragColor=vec4(0.,0.,0.,1.);}'});
 black.blendType=pc.BLEND_NORMAL;black.depthTest=false;black.depthWrite=false;black.cull=pc.CULLFACE_NONE;
 const mi=new pc.MeshInstance(mesh,black);mi.drawOrder=1999;mi.cull=false;
 const bg=new pc.Entity('Fire label background');bg.addComponent('render',{meshInstances:[mi],layers:[runtime.fireVolume.layer.id]});app.root.addChild(bg);bg.enabled=false;
 const routes={train:[
 [[4.2,.65,5.5],[2.9,.7,3.5]],[[1.3,.55,4.6],[2.8,.65,3.5]],[[3.9,.7,2.0],[2.8,.7,3.5]],
 [[4.3,.62,5.7],[5.5,.7,4.7]],[[6.65,.55,3.8],[5.5,.8,4.7]],[[4.25,.72,2.0],[5.4,.7,3.3]],
 [[.2,.6,3.3],[-2.1,.9,2.1]],[[-.5,.72,.6],[-2.1,1.,1.8]],[[1.,.65,5.7],[2.8,.7,5.2]],
 [[3.9,.55,6.25],[2.8,.8,5.]],[[6.3,.75,6.2],[3.1,1.,3.4]],[[1.,.75,2.3],[3.6,.8,1.2]]],
 val:[[[4.,.5,4.4],[2.8,.8,3.5]],[[6.6,.8,5.9],[5.5,.75,4.5]],[[.1,.7,1.3],[-2.1,.95,2.1]]],
 test:[[[1.1,.48,3.8],[3.,.8,3.5]],[[6.55,.65,2.1],[5.45,.8,3.6]],[[.2,.5,4.2],[-2.1,1.,2.]],[[0.,.72,2.7],[-2.1,.95,2.1]]],
 };
 const rendered=(count=1)=>new Promise(resolve=>{const tick=()=>{if(--count<=0){app.off('postrender',tick);resolve();}};app.on('postrender',tick);app.renderNextFrame=true;});
 const capture=()=>new Promise(resolve=>{app.once('postrender',()=>resolve(canvas.toDataURL('image/png')));app.renderNextFrame=true;});
 async function run(probe){
  if(busy)return;stream.stop();busy=true;study.stop();runtime.resize(640,360,1);camera.camera.fov=70;
  try{
   const samples=[];
   for(const [split,rs] of Object.entries(routes))for(let r=0;r<rs.length;r++){
    const count=split==='train'?75:40;
    for(let i=0;i<count;i++){
     const [base,target]=rs[r],theta=i*2.39996323+r,position=[base[0]+.14*Math.sin(theta),base[1]+.035*Math.cos(theta),base[2]+.14*Math.cos(theta)];
     const noFire=i%8===0,time=noFire?0:1+23*((i*17+r*7)%count)/(count-1);
     samples.push({id:`${split}_r${String(r).padStart(2,'0')}_${String(i).padStart(3,'0')}`,split,route:`${split}_${r}`,position,target,time,noFire,
      emission:split==='train'?.35+.3*((i*13+r)%19)/18:.5,smoke:split==='train'?4+8*((i*11+r)%17)/16:7});
    }
   }
   const chosen=probe==='cabinet'?samples.filter(s=>s.split==='test'&&s.route==='test_3'):probe?[samples[5],samples[6*75+24],samples.find(s=>s.split==='test'&&!s.noFire)]:samples;
   for(let i=0;i<chosen.length;i++){
    const s=chosen[i];status.textContent=`${probe?'检查':'导出'} ${i+1}/${chosen.length} · ${s.id}`;
    await study.setMode('houdini');study.seek(s.time/24);
    runtime.cameraController.framePose(new pc.Vec3(...s.position),new pc.Vec3(...s.target));
    volume.material.setParameter('uEmission',s.emission);volume.material.setParameter('uSmoke',s.smoke);
    bg.enabled=false;volume.material.setParameter('uLabelPass',0);await rendered(12);
    const rgb=await capture();
    const pose={world:Array.from(camera.getWorldTransform().data),projection:Array.from(camera.camera.projectionMatrix.data),fov:70,width:640,height:360};
    bg.enabled=true;volume.material.setParameter('uLabelPass',1);await rendered(2);const label=await capture();
    bg.enabled=false;volume.material.setParameter('uLabelPass',0);
    const response=await fetch('/capture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:(probe===true?'probe_':'')+s.id,rgb,label,meta:{...s,pose,source:'room-fire-v1',label:'depth-clipped, smoke-attenuated emission luminance; UNORM8; threshold set in dataset conversion'}})});
    if(!response.ok)throw Error(await response.text());
   }
   status.textContent=`完成 ${chosen.length} 张 RGB 与火焰贡献标签`;
  }catch(e){status.textContent='导出失败：'+e.message;console.error(e);}
  finally{bg.enabled=false;volume.material.setParameter('uLabelPass',0);runtime.resize(1280,720,1);camera.camera.fov=60;study.setView('front');study.seek(21/24);volume.material.setParameter('uEmission',.5);volume.material.setParameter('uSmoke',7);busy=false;}
 }
 panel.querySelector('#vision-probe').onclick=()=>run(true);panel.querySelector('#vision-export').onclick=()=>run(false);
}
