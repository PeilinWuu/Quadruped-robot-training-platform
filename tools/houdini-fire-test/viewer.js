import * as pc from 'playcanvas';
import {GSplatRelighting} from 'playcanvas/scripts/esm/gsplat/gsplat-relighting.mjs';
import {PlayCanvasGsRuntime} from '../../src/features/gaussian-viewer/renderer/PlayCanvasGsRuntime.ts';
import {firePlaybackService as fire} from '../../src/services/fire-playback/firePlaybackService.ts';
import {createHoudiniVolume} from './browser-volume.ts';
import {createSolidOverlay} from './solid-overlay.js';
import {createSceneOverlay} from './scene-overlay.js';
import {createGsSourceOverlay} from './gs-source-overlay.js';
import {createGsDamage} from './gs-damage.js';
import {installVisionCapture} from './vision-capture.js';
const $=id=>document.getElementById(id);
const runtime=new PlayCanvasGsRuntime({canvas:$('canvas'),onStatusChange:s=>window.runtimeStatus=s});
window.runtime=runtime;runtime.resize(1280,720,1);runtime.start();
try{
 await runtime.loadScene({kind:'dev-public-url',url:'/gs/local/houdini-office.sog',displayName:'office_01 Houdini'});
 runtime.setRobotVisible(false);
 const app=runtime.app,camera=runtime.cameraEntity,depth=runtime.depthCapture;
 camera.camera.fov=60;camera.camera.nearClip=.03;camera.camera.farClip=30;
 $('status').textContent='加载 Houdini 烟火体积…';
 const legacy=new URLSearchParams(location.search).get('source')==='legacy';
 const generalized=new URLSearchParams(location.search).get('source')==='gs-generalization';
 const gsNative=generalized||new URLSearchParams(location.search).get('source')==='gs-native';
 const generalCases={'chair116-fem':'椅 #116 · 分层热力有限元','chair116-deform':'椅 #116 · 受热弯曲试验','room-fire':'室内火灾 · 家具与柜体蔓延','multi-ignition':'中央餐桌组 · 三处座垫起火','chair-table-front':'椅 → 桌 · 桌面持续蔓延','chair-table-easy':'椅 #116 → 桌 #113 · 易引燃材料','chair-table-spread':'椅 #116 → 桌 #113 · 原含水率 8%','chair-table-dry':'椅 #116 → 桌 #113 · 仅含水率改为 2%','chair116-material':'椅 #116 · 分层材料燃烧','chair116-char':'椅 #116 · 炭化与火焰','chair116-back':'椅 #116 · 靠背点火','chair117-seat':'椅 #117 · 座面点火','table113-edge':'桌 #113 · 桌边点火','chair116-cut':'椅 #116 · 断开几何对照'};
 const requestedCase=new URLSearchParams(location.search).get('case');
 const nativeCase=generalized?(Object.hasOwn(generalCases,requestedCase)?requestedCase:'chair116-char'):requestedCase==='no-spread'?'no-spread':'spread';
 const nativeBase=nativeCase==='chair116-fem'?'/houdini-assets/chair116-thermofem-v1/':nativeCase==='chair116-deform'?'/houdini-assets/chair116-deform-v1/':nativeCase==='room-fire'?'/houdini-assets/room-fire-v1/scene/':nativeCase==='multi-ignition'?'/houdini-assets/multi-ignition-v1/central-table/':nativeCase==='chair-table-front'?'/houdini-assets/chair-table-front-v1/spread/':nativeCase==='chair-table-easy'?'/houdini-assets/chair-table-easy-v1/easy/':nativeCase==='chair-table-dry'?'/houdini-assets/chair-table-sensitivity-v1/dry/':nativeCase==='chair-table-spread'?'/houdini-assets/chair-table-v1/spread/':'/houdini-assets/'+(nativeCase==='chair116-material'?'chair-material-v1/':nativeCase==='chair116-char'?'gs-char-refine-v5/':generalized?'gs-generalization-v2/':'gs-native-teacher-v1/')+nativeCase+'/';
 const sceneMode=!gsNative&&new URLSearchParams(location.search).get('scenario')==='scene';
 const requestedMaterial=new URLSearchParams(location.search).get('material');
 const materialCase=['front','flammable','balanced','textile','coated','barrier'].includes(requestedMaterial)?requestedMaterial:'legacy';
 if(sceneMode){$('material-panel').hidden=false;$('material-case').value=materialCase;$('material-case').onchange=()=>{const url=new URL(location.href);url.searchParams.set('material',$('material-case').value);location.assign(url);};}
 const sceneVolume='/houdini-assets/scene-fire/'+(materialCase==='legacy'?'volume':materialCase==='front'?'volume-spread-front':'volume-material-'+materialCase)+'/';
 const qualityVersion=new URLSearchParams(location.search).get('quality');
 const qualityClip=nativeCase==='chair116-material'&&['1','2'].includes(qualityVersion);
 const morphologyClip=nativeCase==='chair-table-front'&&new URLSearchParams(location.search).get('morphology')==='1';
 const surfacePatches=['room-fire','multi-ignition'].includes(nativeCase)||nativeCase==='chair-table-front'&&new URLSearchParams(location.search).get('patches')==='1';
 const radianceStudy=nativeCase==='chair116-fem'&&new URLSearchParams(location.search).get('radiance')==='1';
 const volume=await createHoudiniVolume(app,runtime.fireVolume.layer,gsNative?nativeBase+(surfacePatches?'volume-patches/':morphologyClip?'volume-morphology/':qualityClip?(qualityVersion==='2'?'volume-source-coupled/':'volume-lookdev/'):nativeCase==='chair116-material'&&new URLSearchParams(location.search).get('preview')==='1'?'volume-preview/':'volume/'):sceneMode?sceneVolume:legacy?'/houdini-assets/table-fire-v2/':'/houdini-assets/solid-volume/',radianceStudy?{incidentBase:nativeBase+'radiance-study/'}:{});
 const solid=sceneMode?await createSceneOverlay(app,runtime.fireVolume.layer,volume.meta.solidPlayback):volume.meta.solidPlayback?await createSolidOverlay(app,runtime.fireVolume.layer,volume.meta.solidPlayback):null;
 const sourceOverlay=gsNative?await createGsSourceOverlay(app,runtime.fireVolume.layer,nativeBase):null;
 const damage=generalized&&['chair116-fem','chair116-deform','room-fire','multi-ignition','chair116-char','chair116-material','chair-table-front','chair-table-spread','chair-table-dry','chair-table-easy'].includes(nativeCase)?await createGsDamage(app,nativeBase):null;
 if(sceneMode){const emission=materialCase==='balanced'?14:35;volume.material.setParameter('uEmission',emission);$('emission').value=String(emission);$('emission-value').value=String(emission);}
 if(sceneMode&&materialCase==='balanced'){volume.material.setParameter('uSmoke',6);$('smoke').value='6';$('smoke-value').value='6';}
 if(sceneMode){document.querySelector('h1').textContent='场景物体蔓延 · 两桌八椅';document.querySelector('header div').textContent='表面受热 → 热解与燃料消耗 → 邻近物体受热与局部点燃';$('scene-note').textContent='本例：仅对椅 #116 施加 180 秒初始加热，半径 0.45 米。GS 标签与重建表面共同限定燃料，桌椅归属冲突处已剔除。软垫参数是假设。固相 15 倍加速；局部二次点燃不等于持续火场蔓延。';document.querySelector('#solid-map + p').textContent='俯视：颜色区分物体，黄色表示正在燃烧的表面。表面诊断可检查归属、受热和燃料；未确认的几何不作为燃料。';}
 if(sceneMode&&materialCase!=='legacy'){document.querySelector('h1').textContent='分层材质与火势传播 · '+$('material-case').selectedOptions[0].textContent;$('scene-note').textContent='八张绿色座面采用所选分层假设，木架与桌子保持木质。面层和填料分别计算传热、热解及产烟；炭化显示只取外表层。仅初始椅子加热 180 秒，半径 0.45 米。材料未经实测；模型时间以 15 倍速度展示。';}
 $('solid-panel').hidden=!solid;
 if(gsNative){
  document.title=generalized?'GS 几何迁移 · '+generalCases[nativeCase]:'GS 椅子驱动燃烧 · '+(nativeCase==='spread'?'表面传播':'关闭传播');
  document.querySelector('h1').textContent=document.title;
  document.querySelector('header div').textContent='GS 支持的物体表面 → FieryGS 固相传播 → Houdini 三维烟火场 → GS 遮挡合成';
  document.querySelector('header p').hidden=true;
  const note=document.createElement('p');note.className='note';note.textContent=generalized?`同房间、不同物体与点火位置的管线迁移验证；不是学习模型的泛化。仅实例 #${volume.meta.gsNative.instance} 产生火源。${volume.meta.gsNative.speed} 个模型时间单位对应 1 秒气相模拟。`:'仅椅 #116 是火源。座面局部点火后，表面传播决定后续火源位置。2 个归一化模型时间单位对应 1 秒烟火模拟；材质未经标定，无气相到固相的热反馈。当前 GS 本体不变形、不移除。';document.querySelector('header').append(note);
  if(generalized){$('native-case').replaceChildren(...Object.entries(generalCases).map(([value,label])=>new Option(label,value)));document.querySelector('#native-panel .note').textContent='切换物体与点火条件进行对照。断开对照移除中间 6 cm 的燃料连接，原始 GS 仍保留作位置参照。';}
  $('native-panel').hidden=false;$('native-case').value=nativeCase;
  $('native-case').onchange=()=>{const url=new URL(location.href);url.searchParams.set('case',$('native-case').value);if($('native-case').value!=='chair116-fem')url.searchParams.delete('radiance');location.assign(url);};
  $('mode').querySelector('[value="fierygs"]').remove();
  const diagnostic=document.createElement('option');diagnostic.value='source';diagnostic.textContent='表面诊断（黄：燃烧；蓝：未燃；褐：耗尽）';$('mode').append(diagnostic);
  if(damage){$('damage-panel').hidden=false;$('mode').append(new Option('只看 GS 炭化','damage'));$('damage-mode').onchange=()=>seek(progress);$('damage-note').textContent=`仅按燃料消耗改变表面颜色。保留物体形状与全部高斯，不淡出、不变形。炭化覆盖 ${damage.meta.matchedGaussians}/${damage.meta.semanticCandidates} 个可靠对应的高斯。`;}
  const emission=damage?12:5;volume.material.setParameter('uEmission',emission);$('emission').value=String(emission);$('emission-value').value=String(emission);
  volume.material.setParameter('uSmoke',6);$('smoke').value='6';$('smoke-value').value='6';
  volume.material.setParameter('uFireOrigin',[2.48,.5,3.8]);
  if(volume.meta.gsNative.materialStudy){
   document.title='GS 椅 #116 · 材料驱动燃烧';document.querySelector('h1').textContent=document.title;
   document.querySelector('header div').textContent='椅子材料受热与热解 → 有限燃料驱动烟火 → GS 表面碳化';
   note.textContent='假设绿色织物＋50 mm 泡沫座垫、木质靠背和框架。仅座面局部加热 45 秒，其后火势由材料状态与简化回热决定。材料过程 12 倍加速映射到烟火模拟；未校准，不含氧气或气固双向 CFD。';
   $('damage-note').textContent='碳化取自表面层的热解转化；椅子几何、透明度保持不变。';
   $('mode').append(new Option('材料分区（绿：座垫；橙：靠背；蓝：框架）','materials'));
   document.querySelector('#native-panel .note').textContent='本例只燃烧椅 #116；材料分区与表面诊断可检查火源和 GS 的对应。';
   volume.material.setParameter('uEmission',12);$('emission').value='12';$('emission-value').value='12';
   volume.material.setParameter('uSmoke',3);$('smoke').value='3';$('smoke-value').value='3';
  }
  if(volume.meta.gsNative.pairStudy){
   document.title='椅 #116 → 桌 #113 · 受热与二次点燃';document.querySelector('h1').textContent=document.title;
   document.querySelector('header div').textContent='仅椅子初始点火 → 跨间隙受热 → 桌子局部点燃';
   note.textContent='椅子材料与上一版相同；桌子假设为木质，仅椅子局部加热 45 秒。桌子通过有遮挡判断、能量受限的简化辐射与羽流模型受热，没有另加点火器。12 倍材料时间映射；并非气固双向 CFD。';
   document.querySelector('#native-panel .note').textContent='桌子只出现小范围二次点燃。显示“桌子受热”或“表面诊断”可检查其位置。';
   $('mode').append(new Option('桌子受热（蓝 20℃ → 红 520℃）','heat'));
   $('mode').querySelector('[value="materials"]').textContent='材料分区（绿座垫／橙靠背／蓝椅架／褐桌子）';
   $('damage-note').textContent='碳化取自表面层热解；椅子和桌子均保留形状及透明度。';
   const reportLink=document.createElement('a');reportLink.href='/houdini-assets/chair-table-sensitivity-v1/index.html';reportLink.textContent='查看材料、间距与遮挡对照';document.querySelector('header').append(reportLink);
   if(volume.meta.gsNative.sensitivityCase==='dry'){
    document.title='椅 → 桌 · 仅桌子含水率 8% → 2%';document.querySelector('h1').textContent=document.title;
    note.textContent+=' 本对照只将桌子含水率从 8% 改为 2%；密度、热解动力学、几何和点火条件保持相同。烟火为重新计算的缓存。';
   }
   if(volume.meta.gsNative.sensitivityCase==='easy'){
    document.title='椅 → 桌 · 降低桌子引燃难度';document.querySelector('h1').textContent=document.title;
    note.textContent='假设易引燃桌子：热解活化能 125 → 110 kJ/mol；表面点燃判据 570 → 520 K（约 297 → 247℃），释放通量阈值同步降低。含水率、密度、几何和椅子火源保持原版。桌子没有独立点火器。12 倍材料时间映射；非实测材料或气固双向 CFD。';
    document.querySelector('#native-panel .note').textContent='切换原版检查引燃速度与范围。表面诊断显示当前燃烧位置；碳化只改变 RGB，保留全部几何。';
    reportLink.href='/houdini-assets/chair-table-easy-v1/index.html';reportLink.textContent='查看易引燃材料与撤源对照';
   }
  }
  for(const [key,label] of Object.entries({front:'物体正面',close:'物体近景',low:'低视角遮挡检查',contact:'表面近景',contactSide:'表面侧视'}))$('view').querySelector(`[value="${key}"]`).textContent=label;
 }
 if(sceneMode&&materialCase==='front'){
  document.querySelector('h1').textContent='从座面起火 · 连续表面蔓延';
  $('scene-note').textContent='局部加热仅作用于椅 #116 连续座面，路径半径 0.18 米，60 秒后撤除。火焰向相邻表面返还有限热量，受热达到条件才点燃。织物与泡沫仍是假设；当前会自行熄灭，尚未形成持续火场。模型时间以 15 倍速度展示。';
 }
 if(sceneMode&&materialCase==='flammable'){
  document.querySelector('h1').textContent='椅子持续燃烧 · 高可燃性假设';
  $('scene-note').textContent='假设座垫为较少残炭、较易热解的 80 毫米填料，密度 70 kg/m³；不是实测材质。仅椅 #116 局部加热 60 秒，半径 0.18 米，随后由有限燃料和热反馈决定火势。采用 1 毫米以内分层与热路径收缩；木架及桌子参数不变。15 倍加速回放，尚非经过验证的真实火场。';
 }
 if(sceneMode&&materialCase==='balanced'){
  document.querySelector('h1').textContent='座面与椅架受热 · 有限接触传播';
  $('scene-note').textContent='座垫假设为 60 毫米、45 kg/m³；60 秒后撤除局部点火。局部回热中的35%沿已有网格连接分配，可绕过表面转角，不能跨越断开的几何。各部位受热后自行热解，未强制点燃椅腿。低曝光烟火仅为视觉近似；未实现熔滴和气固双向耦合。材料时间15倍加速。';
 }
 if(volume.meta.pyroLook){
  const exposure=volume.meta.pyroLook.displayExposure??1;
  volume.material.setParameter('uEmission',exposure);$('emission').max=String(Math.max(4,exposure));$('emission').step='.05';$('emission').value=String(exposure);$('emission-value').value=String(exposure);
  const smoke=volume.meta.pyroLook.densityScale;volume.material.setParameter('uSmoke',smoke);$('smoke').value=String(smoke);$('smoke-value').value=String(smoke);
  if(qualityClip){document.title='GS 椅子火场 · 离线外观与连续回放';document.querySelector('h1').textContent=document.title;document.querySelector('header div').textContent='材料表面火源 · 原生 24 帧/秒片段 · Houdini 外观映射 · GS 遮挡与碳化';}
  if(qualityClip&&qualityVersion==='2'){
   document.title='GS 椅子火场 · 座面燃烧';document.querySelector('h1').textContent=document.title;
   document.querySelector('header div').textContent='表面起火 · 火舌上升 · 烟雾与碳化 · 三维回放';
   for(const note of document.querySelectorAll('header .note'))if(!note.hidden)note.textContent='椅子座面局部点火，烟火来自离线仿真；材料按外观假设。椅子保持形状，表面随燃烧碳化。';
  }
 }
 if(volume.meta.gsNative?.visualFront){
  document.title='椅子引燃桌面 · GS 火势蔓延';document.querySelector('h1').textContent=document.title;
  document.querySelector('header div').textContent='椅子起火 → 桌边受热 → 桌面火势扩展';
  for(const note of document.querySelectorAll('header .note'))if(!note.hidden)note.textContent='桌面按可燃表层设定：椅子累计受热触发桌边，燃烧沿桌面扩展。离线烟火与 GS 碳化回放；传播速度与燃料释放为视觉制作参数。';
  for(const link of document.querySelectorAll('header a'))link.hidden=true;
  document.querySelector('#native-panel .note').textContent='桌面产生独立火源；切换表面诊断可查看从边缘向内部的传播。';
  if(surfacePatches){
   document.title='椅子引燃桌面 · 斑块火源';document.querySelector('h1').textContent=document.title;
   document.querySelector('#native-panel .note').textContent='火源强弱沿已点燃表面平滑变化，每个物体的总源强保持原时间线。表面诊断显示点燃范围。';
  }
  $('damage-note').textContent='椅子沿用材料模型的碳化；桌面按燃烧历时逐渐变黑。几何与透明度保持固定。';
  const heatOption=$('mode').querySelector('[value="heat"]');if(heatOption)heatOption.textContent='桌面受热示意（制作模型）';
  $('look-panel').hidden=false;
  const applyLook=()=>{
   const on=$('look-grade').checked;
   volume.material.setParameter('uLookdev',on?1:0);
   for(const [id,param,value] of [['emission','uEmission',on?.5:volume.meta.pyroLook.displayExposure],['smoke','uSmoke',on?7:volume.meta.pyroLook.densityScale]]){
    volume.material.setParameter(param,value);$(id).value=String(value);$(id+'-value').value=String(value);
   }
  };
  $('look-grade').onchange=applyLook;applyLook();
 }
 if(volume.meta.gsNative?.multiIgnition){
  document.title='中央餐桌组 · 多点起火';document.querySelector('h1').textContent=document.title;
  document.querySelector('header div').textContent='三处座垫错时起火 → 中央圆桌蔓延 → 局部火场';
  for(const note of document.querySelectorAll('header .note'))if(!note.hidden)note.textContent='左侧、右侧、桌后座垫分别在 0、2、3.5 秒开始点火过程；中央圆桌沿用 4 秒起始的桌边蔓延。新增点火为制作设定，不代表预测了跨物体引燃。其余家具、通道保持不燃。';
  $('damage-note').textContent='三把椅子和圆桌随各自燃烧时间线碳化，所有 GS 物体保持原形。';
  document.querySelector('#native-panel .note').textContent='火源落在各物体真实表面，沿用连续变化的斑块供燃。保留第四把椅子与外围家具，避免整片同时起火。';
 }
 if(volume.meta.gsNative?.roomFire){
  document.title='室内火灾 · 家具与柜体蔓延';document.querySelector('h1').textContent=document.title;
  document.querySelector('header div').textContent='局部起火 → 邻近家具受热 → 多区燃烧与烟气积聚';
  for(const note of document.querySelectorAll('header .note'))if(!note.hidden)note.textContent='中央座椅、右侧座椅、左墙木柜为三个初始火点。其余物体按材料假设、表面连接和有遮挡的邻近受热发展；瓷砖及餐具不供燃，水果和鲜花需要先受热失水。制作时间经过压缩。';
  $('damage-note').textContent='受火家具逐步碳化；场景保留原始几何。材料与蔓延参数是假设，未求解缺氧、轰燃或倒塌。';
  document.querySelector('#native-panel .note').textContent='切换表面诊断查看火源落点。只有三个初始点，其余引燃由邻近热剂量触发，再沿同物体网格表面传播。';
  $('mode').querySelector('[value="materials"]').textContent='材料分区（假设参数）';
  const materialLink=document.createElement('a');materialLink.href=nativeBase+'materials.html';materialLink.textContent='查看材料参数与引燃顺序';materialLink.target='_blank';document.querySelector('header').append(materialLink);
 }
 if(volume.meta.gsNative?.deformation){
  volume.material.setParameter('uLookdev',1);volume.material.setParameter('uSmoke',7);$('smoke').value='7';$('smoke-value').value='7';
  const fem=volume.meta.gsNative.deformation.method==='thermal-fem';
  document.title=fem?'GS 椅背 · 分层热力有限元':'GS 椅背 · 材料驱动形变';document.querySelector('h1').textContent=document.title;
  document.querySelector('header div').textContent=fem?'两侧受热与失水热解 → 材料收缩与刚度变化 → 重力及连接约束下的平衡 → GS 与火源随动':'受热与碳化 → 椅背有限弯曲 → 火源与碰撞体随动 → 离线三维烟火';
  for(const note of document.querySelectorAll('header .note'))if(!note.hidden)note.textContent=fem?`假设 8 mm 木质椅背、两处底部连接。8 秒片段对应 96 秒材料历程；GS 最大位移 ${(damage.meta.motion.maxDisplacementM*1000).toFixed(1)} mm。形变来自力学平衡，没有预设弯曲角；热输入仍为单向近似，不含接触、断裂和气固双向反馈。`:'椅背根部固定。8 秒片段对应 96 秒假设材料历程；最大弯曲约 7.4°，位移约 1.2 cm。这是简化单向受热形变，不含断裂、烧毁或气固双向反馈。';
  $('damage-note').textContent='565 个可靠绑定的椅背高斯同步更新位置、朝向和尺度；碳化保留原材料编号。选择“只看椅背形变与碳化”观察细小位移，或用表面诊断核对火源。';
  $('mode').querySelector('[value="damage"]').textContent='只看椅背形变与碳化';
  $('mode').querySelector('[value="off"]').textContent='只看形变 GS（无碳化）';
  $('damage-mode').querySelector('[value="off"]').textContent='原始颜色（保留形变）';
  document.querySelector('#native-panel .note').textContent='本例先验证椅背、燃烧源和碰撞边界的一致运动；原房间火场保留在场景列表中。';
 }
 // Keep relighting on a separate proxy layer; the GS model supplies visible geometry.
 camera.addComponent('script');const relight=camera.script.create(GSplatRelighting);relight.update();relight.enabled=false;
 const asset=new pc.Asset('GS lighting proxy','container',{url:'/houdini-proxy.glb'});app.assets.add(asset);
 await new Promise((ok,no)=>{asset.ready(ok);asset.on('error',no);app.assets.load(asset);});
 const proxy=asset.resource.instantiateRenderEntity(),mat=new pc.StandardMaterial();
 mat.diffuse=new pc.Color(.5,.5,.5);mat.emissive=new pc.Color(.735357,.735357,.735357);mat.cull=pc.CULLFACE_NONE;
 relight.configureMaterial(mat);
 for(const r of proxy.findComponents('render')){r.layers=[relight.layer.id];for(const mi of r.meshInstances){mi.material=mat;mi.castShadow=false;}}
 app.root.addChild(proxy);
 const light=new pc.Entity('Houdini fire illumination');light.addComponent('light',{type:'omni',color:new pc.Color(1,.29,.055),intensity:1,range:2.2,castShadows:false,layers:[relight.layer.id]});
 light.setPosition(2.95,1.05,3.4);app.root.addChild(light);
 if(gsNative)light.setPosition(2.48,.65,3.8);
 const practicalLights=volume.meta.gsNative?.visualFront?(volume.meta.gsNative.roomFire?volume.meta.gsNative.roomFire.events.filter(o=>o.id<150||[437,438].includes(o.id)).map(o=>o.id):(volume.meta.gsNative.instances||[116,113])).map(id=>{
  const e=new pc.Entity('Surface fire fill '+id),p=sourceOverlay.objectCenters[id];
  e.addComponent('light',{type:'omni',color:new pc.Color(1,.32,.075),intensity:0,range:1.6,castShadows:false,layers:[relight.layer.id]});
  e.setPosition(p[0],p[1]+.22,p[2]);app.root.addChild(e);return {id,entity:e};
 }):[];
 const sceneLights=sceneMode?solid.meta.objects.map(o=>{const e=new pc.Entity('Fire instance '+o.id);e.addComponent('light',{type:'omni',color:new pc.Color(1,.29,.055),intensity:0,range:2.2,castShadows:false,layers:[relight.layer.id]});const ps=solid.geometry.position.filter((p,i)=>solid.geometry.owner[i]===o.id);const p=ps.reduce((sum,p)=>sum.map((v,i)=>v+p[i]/ps.length),[0,0,0]);e.setPosition(p[0],p[1]+.2,p[2]);app.root.addChild(e);return {id:o.id,entity:e};}):[];
 let mode='houdini',playing=false,progress=.5,orbit=false,orbitTime=0,lighting=true,occlusion=true,shadow=true;
 let fps=0,elapsed=0,frames=0;
 const views={front:{position:[5.733851,1.4,3.393766],target:[2.95,1.15,3.4]},oblique:{position:[4.9,1.5,4.9],target:[2.95,1.2,3.4]},low:{position:[4.9,.4,3.4],target:[2.95,.95,3.4]},wide:{position:[6.2,2.1,5.8],target:[2.95,1.5,3.4]}};
 views.close={position:[4.6,1.35,3.7],target:[2.95,1.15,3.4]};
 views.contact={position:[3.5,.88,4.2],target:[2.67,.72,3.44]};
 views.contactSide={position:[2.1,.83,4.2],target:[2.67,.72,3.44]};
 if(sceneMode){views.front={position:[5.6,1.8,6.9],target:[2.9,.8,4.25]};views.close={position:[4.1,1.3,4.6],target:[2.45,.65,3.8]};views.wide={position:[6.2,2.3,7.4],target:[2.9,1.1,4.3]};}
 if(sceneMode){views.contact={position:[2.9,.63,4.2],target:[2.45,.49,3.8]};views.contactSide={position:[2.7,.57,3.3],target:[2.45,.45,3.8]};}
 if(gsNative){views.front={position:[3.75,1.05,4.75],target:[2.48,.48,3.8]};views.close={position:[3.3,.95,4.55],target:[2.48,.48,3.8]};views.contact={position:[2.9,.63,4.2],target:[2.45,.49,3.8]};views.contactSide={position:[2.7,.57,3.3],target:[2.45,.45,3.8]};views.low={position:[3.6,.3,4.5],target:[2.48,.35,3.8]};views.oblique={position:[1.3,1.1,4.6],target:[2.48,.5,3.8]};}
 if(generalized){const lo=volume.meta.gsNative.lower,hi=volume.meta.gsNative.upper,c=lo.map((v,i)=>(v+hi[i])/2);for(const v of Object.values(views)){const delta=c.map((x,i)=>x-[2.48,.48,3.8][i]);v.position=v.position.map((x,i)=>x+delta[i]);v.target=v.target.map((x,i)=>x+delta[i]);}light.setPosition(c[0],c[1]+.15,c[2]);volume.material.setParameter('uFireOrigin',c);}
 if(volume.meta.gsNative?.pairStudy){views.front={position:[4.3,1.45,5.1],target:[2.72,.68,3.55]};views.close={position:[3.65,1.12,4.25],target:[2.75,.6,3.6]};}
 if(volume.meta.gsNative?.visualFront){views.front={position:[4.05,1.5,4.85],target:[2.65,.9,3.65]};views.close={position:[3.85,1.5,4.6],target:[2.68,.95,3.6]};}
 if(volume.meta.gsNative?.multiIgnition){
  views.front={position:[4.8,1.85,5.15],target:[2.9,.95,3.4]};
  views.close={position:[4.15,1.75,4.65],target:[2.9,.95,3.4]};
  views.oblique={position:[1.25,1.8,4.95],target:[2.85,.95,3.4]};
  views.wide={position:[5.6,2.3,6.],target:[2.9,.95,3.7]};
 }
 if(volume.meta.gsNative?.roomFire){
  views.front={position:[6.3,2.1,6.25],target:[1.65,1.15,2.9]};
  views.wide={position:[6.45,2.6,6.35],target:[1.2,1.1,2.8]};
  views.close={position:[4.8,1.8,5.15],target:[2.9,.95,3.4]};
  views.oblique={position:[.4,1.9,5.8],target:[4.1,1.,3.5]};
  views.contact={position:[.65,1.65,4.1],target:[-2.05,1.,2.]};
  views.contactSide={position:[6.35,1.8,5.95],target:[5.5,1.,4.1]};
  $('view').querySelector('[value="contact"]').textContent='柜台火区';
  $('view').querySelector('[value="contactSide"]').textContent='右侧餐桌火区';
 }
 function setView(name){orbit=false;const v=views[name];runtime.cameraController.framePose(new pc.Vec3(...v.position),new pc.Vec3(...v.target));$('view').value=name;}
 function setDepth(on){occlusion=on;fire.depthOcclusion=on;$('depth').checked=on;}
 function setLight(on){lighting=on;$('light').checked=on;}
 function setShadow(on){shadow=on;volume.material.setParameter('uShadow',on?1:0);$('shadow').checked=on;}
 function seek(t){progress=Math.max(0,Math.min(1,t));volume.seek(progress);solid?.seek(progress);if(sourceOverlay){const rows=volume.meta.gsNative.rows,x=progress*(rows.length-1),j=Math.floor(x),k=Math.min(j+1,rows.length-1),index=damage?.meta.motion?rows[j].solidIndex*(1-(x-j))+rows[k].solidIndex*(x-j):rows[Math.round(x)].solidIndex;sourceOverlay.seek(index);if(damage){damage.seek(index);damage.setMode(mode==='off'?'off':$('damage-mode').value);}}if(mode==='fierygs')fire.seek(Math.round(progress*(fire.getMetadata().playback.frameCount-1)));$('time').value=progress;updateStatus();}
 async function setMode(value){playing=false;fire.pause();
  if(value==='fierygs'&&!fire.getMetadata()){await fire.load('/houdini-baseline/');if(fire.getState().phase==='error')throw Error(fire.getState().error);fire.autoQuality=false;fire.setQuality('high');fire.pause();}
  mode=value;$('mode').value=value;seek(progress);
 }
 const originalDepth=runtime.depthPass.execute;
 runtime.depthPass.execute=()=>{originalDepth();if(mode==='houdini'||mode==='source'||mode==='materials'||mode==='heat')depth.renderGpu(occlusion,true);
  const m=volume.material;m.setParameter('uDepth',depth.texture);m.setParameter('uDepthOn',occlusion&&depth.active?1:0);
  m.setParameter('uFarClip',camera.camera.farClip);m.setParameter('uViewport',[app.graphicsDevice.width,app.graphicsDevice.height]);};
 const depthExecute=runtime.depthPass.execute;
 runtime.depthPass.execute=()=>{depthExecute();volume.material.setParameter('uNearClip',camera.camera.nearClip);solid?.updateDepth(depth,camera);sourceOverlay?.updateDepth(depth,camera,occlusion);};
 const duration=(volume.meta.frames.length-1)/volume.meta.fps;
 const firstSceneIgnition=sceneMode?Math.min(...solid.meta.events.map(e=>e.time)):0;
 function updateStatus(){const clock=volume.meta.solidPlayback;const modelClock=clock?`\n材料时间 ${(clock.firstTime+progress*(clock.lastTime-clock.firstTime)).toFixed(1)} / ${clock.lastTime.toFixed(1)} 秒 · ${clock.speed} 倍加速回放`:'';$('status').textContent=`${volume.meta.frames.length} 帧 · ${volume.meta.fps} 帧/秒素材\n${fps.toFixed(0)} FPS · 遮挡 ${occlusion?depth.status:'关闭'}\n${playing?'播放中':'已暂停'} · 回放 ${(progress*duration).toFixed(2)} / ${duration.toFixed(2)} 秒${modelClock}`;
  if(gsNative){const row=volume.meta.gsNative.rows[Math.round(progress*(volume.meta.frames.length-1))];$('status').textContent+=`\n燃烧表面采样点 ${row.burning} / ${volume.meta.gsNative.sourceNodes||3891}\n点火区外 ${row.outsideSeed} · 下部 ${row.lower}\n${volume.meta.gsNative.materialStudy?'材料模型时间':'模型时间'} ${row.modelTime.toFixed(2)}${volume.meta.gsNative.materialStudy?' 秒（假设参数）':'（非实测秒）'}`;if(volume.meta.gsNative.materialStudy)$('status').textContent+=`\n${volume.meta.gsNative.visualFront?'源强代理':'模型放热'} ${(row.hrrW/1000).toFixed(1)} kW`;if(damage)$('status').textContent+=`\n单元平均燃料损失 ${(damage.info().damage*100).toFixed(1)}%\n炭化映射 ${damage.meta.matchedGaussians} 个高斯 · ${damage.meta.motion?'材料驱动形变':'固定几何'}`;}
 }
 const roomStatus=updateStatus;
 updateStatus=()=>{roomStatus();if(volume.meta.gsNative?.roomFire){
  const row=volume.meta.gsNative.rows[Math.round(progress*(volume.meta.frames.length-1))];
  const active=row.objects.filter(o=>o.hrrW>100);
  $('status').textContent+=`\n当前燃烧物体 ${active.length} 个 · 支持表面 ${volume.meta.gsNative.instances.length} 个对象\n初始点火 3 处 · 其余为简化受热传播`;
 }};
 const basicStatus=updateStatus;
 updateStatus=()=>{basicStatus();if(volume.meta.gsNative?.pairStudy){
  const row=volume.meta.gsNative.rows[Math.round(progress*(volume.meta.frames.length-1))],table=row.objects.find(o=>o.id===113),chair=row.objects.find(o=>o.id===116);
  const control=volume.meta.gsNative.noCrossControl;
  const controlLabel=volume.meta.gsNative.sensitivityCase==='easy'?'相同易引燃材料':'基准材料';
  const controlNote=control&&control.tableFirstIgnition==null&&control.tablePeakHRRW===0?`\n${controlLabel}关闭跨物体传热对照：桌子未点燃`:'';
  $('status').textContent+=`\n椅子${volume.meta.gsNative.visualFront?'源强代理':'放热'} ${(chair.hrrW/1000).toFixed(2)} kW\n桌子${volume.meta.gsNative.visualFront?'源强代理':'放热'} ${(table.hrrW/1000).toFixed(2)} kW\n${volume.meta.gsNative.visualFront?'桌面温度示意':'桌面最高温'} ${(table.maxTemperatureK-273.15).toFixed(0)}℃\n桌子当前燃烧面积 ${(table.burningAreaM2*10000).toFixed(1)} cm²\n${row.modelTime<volume.meta.gsNative.tableFirstIgnition?'桌子尚未点燃':'桌子首次点燃：'+volume.meta.gsNative.tableFirstIgnition.toFixed(1)+' 模型秒'}${controlNote}`;
 }
 if(volume.meta.gsNative?.multiIgnition){
  const row=volume.meta.gsNative.rows[Math.round(progress*(volume.meta.frames.length-1))];
  for(const o of row.objects)$('status').textContent+=`\n${o.label} #${o.id} · ${(o.hrrW/1000).toFixed(1)} kW · 燃烧面积 ${(o.burningAreaM2*10000).toFixed(0)} cm²`;
 }
 };
 app.on('update',dt=>{
  runtime.fireVolume.entity.enabled=mode==='fierygs';volume.entity.enabled=mode==='houdini'&&(!sceneMode||progress*volume.meta.solidPlayback.lastTime>=firstSceneIgnition);
  if(sourceOverlay){sourceOverlay.entity.enabled=mode==='source'||mode==='materials'||mode==='heat';sourceOverlay.setMaterialMode(mode==='materials');sourceOverlay.setHeatMode(mode==='heat');}
  if(solid){solid.seek(progress);solid.entity.enabled=mode==='houdini'&&$('surface-mode').value!=='off';solid.setAppearanceEnabled?.(mode==='houdini'&&$('surface-mode').value==='char');}
  const hasFlame=volume.meta.frames[Math.round(progress*(volume.meta.frames.length-1))].max[1]>1e-4;
  relight.enabled=proxy.enabled=light.enabled=lighting&&mode==='houdini'&&(!gsNative||hasFlame);
  if(sceneMode){light.enabled=false;for(const l of sceneLights){l.entity.enabled=lighting&&mode==='houdini';l.entity.light.intensity=Math.min(1.5,(solid.info()?.objects.find(o=>o.id===l.id)?.hrrW||0)/15000);}}
  if(relight.enabled)relight.update();
  if(playing){seek(progress+dt/duration);if(progress>=1)playing=false;}
  if(orbit){orbitTime+=dt;const angle=orbitTime*.3;camera.setPosition(2.95+Math.cos(angle)*2.8,1.5,3.4+Math.sin(angle)*2.8);camera.lookAt(2.95,1.1,3.4);}
  const f=Math.round(progress*(volume.meta.frames.length-1));const flame=volume.meta.frames[f].max[1];
  light.light.intensity=solid?Math.min(1.5,(solid.info()?.hrrW||0)/15000):.65+flame*.5;
  if(gsNative)light.light.intensity=flame>1e-4?Math.min(damage? .5:1.5,volume.meta.gsNative.rows[f].sourceSum/(damage?5000:1600)):0;
  if(generalized){const p=volume.meta.gsNative.rows[f].centroid;light.setPosition(p[0],p[1]+.15,p[2]);volume.material.setParameter('uFireOrigin',p);}
  if(practicalLights.length){
   const on=$('look-grade').checked;
   if(on)light.enabled=false;
   const rows=volume.meta.gsNative.rows,x=progress*(rows.length-1),j=Math.floor(x),k=Math.min(j+1,rows.length-1);
   for(const l of practicalLights){
    l.entity.enabled=on&&lighting&&mode==='houdini'&&hasFlame;
    const a=rows[j].objects.find(o=>o.id===l.id).hrrW,b=rows[k].objects.find(o=>o.id===l.id).hrrW;
    l.entity.light.intensity=.65*(1-Math.exp(-(a+(b-a)*(x-j))/65000));
   }
  }
  if(sceneMode&&solid?.info()){const p=solid.info().centroid;light.setPosition(p[0],p[1]+.15,p[2]);volume.material.setParameter('uFireOrigin',p);}
  elapsed+=dt;frames++;if(elapsed>1){fps=frames/elapsed;elapsed=0;frames=0;
   updateStatus();}
  $('play').textContent=playing?'暂停':'播放';
 });
 $('mode').onchange=()=>setMode($('mode').value).catch(e=>$('status').textContent=String(e));
 $('view').onchange=()=>setView($('view').value);$('depth').onchange=()=>setDepth($('depth').checked);$('light').onchange=()=>setLight($('light').checked);$('shadow').onchange=()=>setShadow($('shadow').checked);
 for(const [id,param] of [['emission','uEmission'],['smoke','uSmoke']])$(id).oninput=()=>{volume.material.setParameter(param,+$(id).value);$(id+'-value').value=$(id).value;};
 $('time').oninput=()=>{playing=false;seek(+$('time').value);};$('play').onclick=()=>{if(progress>=1)seek(0);playing=!playing;};$('reset').onclick=()=>{seek(0);playing=true;};$('orbit').onclick=()=>{orbit=!orbit;orbitTime=0;};
 $('save-frame').onclick=()=>{playing=false;app.once('postrender',()=>{
  const shot=document.createElement('canvas');shot.width=$('canvas').width;shot.height=$('canvas').height+64;
  const ctx=shot.getContext('2d');ctx.drawImage($('canvas'),0,0);ctx.fillStyle='#10151b';ctx.fillRect(0,shot.height-64,shot.width,64);
  ctx.fillStyle='#e5eaf0';ctx.font='18px sans-serif';ctx.fillText(document.title,18,shot.height-38);
  ctx.font='14px sans-serif';const row=volume.meta.gsNative?.rows[Math.round(progress*(volume.meta.frames.length-1))];
  ctx.fillText(row?`材料假设 · 模型时间 ${row.modelTime.toFixed(1)} · ${mode} · 固定 GS 几何`:`Houdini · ${mode}`,18,shot.height-14);
  shot.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${nativeCase}-${mode}-${Math.round(progress*1000)}.png`;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);});
 });app.renderNextFrame=true;};
 if(damage)for(const [id,t] of [['damage-start',0],['damage-middle',.5],['damage-end',1]])$(id).onclick=()=>{playing=false;seek(t);};
 setView(sceneMode&&['front','flammable'].includes(materialCase)?'contact':sceneMode&&materialCase!=='legacy'?'close':'front');setDepth(true);setLight(true);seek(sceneMode ? (materialCase==='legacy'?35:['front','flammable','balanced'].includes(materialCase)?0:20)/360 : solid ? 0.4 : damage ? .25 : 0.5);
 if(qualityClip){views.front={position:[4.35,1.5,5.15],target:[2.52,.98,3.8]};setView('front');seek(.5);}
 if(volume.meta.gsNative?.visualFront){
  for(const [id,t,label] of [['damage-start',2/12,'椅子起火'],['damage-middle',6/12,'桌边蔓延'],['damage-end',10/12,'桌面燃烧']]){
   $(id).textContent=label;$(id).onclick=()=>{playing=false;seek(t);};
  }
  seek(10/12);
 }
 if(volume.meta.gsNative?.multiIgnition){
  for(const [id,t,label] of [['damage-start',1.5/12,'首处起火'],['damage-middle',5/12,'多点发展'],['damage-end',8/12,'局部火场']]){
   $(id).textContent=label;$(id).onclick=()=>{playing=false;seek(t);};
  }
  seek(8/12);
 }
 if(volume.meta.gsNative?.roomFire){
  for(const [id,t,label] of [['damage-start',3/24,'初期起火'],['damage-middle',12/24,'家具蔓延'],['damage-end',21/24,'多区火灾']]){
   $(id).textContent=label;$(id).onclick=()=>{playing=false;seek(t);};
  }
  setView('front');seek(21/24);
 }
 if(volume.meta.gsNative?.deformation){
  for(const [id,t,label] of [['damage-start',0,'起火前原形'],['damage-middle',.5,'受热弯曲'],['damage-end',1,'末段形变']]){
   $(id).textContent=label;$(id).onclick=()=>{playing=false;seek(t);};
  }
  views.backrest={position:[1.65,.95,4.5],target:[2.37,.64,3.97]};
  $('view').append(new Option('椅背近景','backrest'));setView('backrest');seek(0);
 }
 if(!radianceStudy&&new URLSearchParams(location.search).get('radiance')==='1'){
  const note=document.createElement('p');note.className='note';note.textContent='当前场景使用原渲染。实验受光仅支持“椅 #116 · 分层热力有限元”，此地址中的实验参数未生效。';document.querySelector('header').append(note);
 }
 if(radianceStudy){
  $('radiance-panel').hidden=false;
  const applyRadiance=()=>{
   const on=$('radiance-grade').checked;
   volume.material.setParameter('uRadianceProfile',on?1:0);
   volume.material.setParameter('uLookdev',1);
   volume.material.setParameter('uSmoke',volume.lightMeta.smokeScale);
   volume.material.setParameter('uEmission',volume.lightMeta.emissionScale);
   $('smoke').value=String(volume.lightMeta.smokeScale);$('smoke-value').value=$('smoke').value;
   $('emission').value=String(volume.lightMeta.emissionScale);$('emission-value').value=$('emission').value;
   // Incident illumination was baked at this smoke extinction. Emission remains
   // linearly adjustable, but changing extinction would require a fresh bake.
   $('smoke').disabled=on;
  };
  $('radiance-grade').onchange=applyRadiance;applyRadiance();
  $('radiance-report').href=nativeBase+'radiance-study/index.html';
  playing=false;seek(.5);
 }
 window.houdiniStudy={runtime,volume,solid,damage,views,setMode,setView,setDepth,setLight,setShadow,seek,
  stop:()=>{playing=false;orbit=false;fire.pause();},play:()=>{playing=true;},
  info:()=>({mode,progress,fps,depth:depth.status,lighting,shadow,solid:solid?.info(),dimensions:volume.meta.dimensions,decodedBytes:volume.decodedBytes,sourceRun:volume.meta.sourceRun,gpuBytes:app.graphicsDevice._vram})};
 window.ready=true;
 if(new URLSearchParams(location.search).get('vision')==='1')installVisionCapture(window.houdiniStudy,$('canvas'));
 window.addEventListener('beforeunload',()=>{damage?.dispose();sourceOverlay?.dispose();solid?.dispose();volume.dispose();runtime.dispose();});
}catch(e){$('status').textContent='加载失败：'+String(e);window.studyError=String(e);console.error(e);}
