import * as pc from 'playcanvas';

const textureSlots=['baseColorTexture','metallicRoughnessTexture','normalTexture'];
export function validatePayloadMetadata(meta){
 const localPoint=p=>Array.isArray(p)&&p.length===3&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<1);
 if(meta?.schema!=='go2-fire-payload-v1'||!localPoint(meta.nozzleTip)||!localPoint(meta.gimbalPivot)||
    !Number.isInteger(meta.triangleCount)||meta.triangleCount<20000||meta.triangleCount>35000||
    !textureSlots.every(name=>meta.textures?.some(t=>t.name===name&&Number.isInteger(t.width)&&
      Number.isInteger(t.height)&&t.width>0&&t.width<=1024&&t.height>0&&t.height<=1024))){
  throw Error('invalid Go2 fire payload metadata');
 }
 return meta;
}

// The caller keeps the primitive attached until both assets are usable.
export async function loadDisplayPayload(readMetadata, readModel){
 try {
  const metadata=validatePayloadMetadata(await readMetadata());
  const entity=await readModel();
  return entity?{metadata,entity}:null;
 } catch {return null;}
}

export function createExtinguisherRig(robotRoot,spray,{app=null,baseUrl='/fire-showcase-equipment'}={}){
 const root=new pc.Entity('Back-mounted fire extinguisher');robotRoot.addChild(root);
 const fallback=new pc.Entity('Primitive fallback payload');root.addChild(fallback);
 const materials={};
 for(const [key,color,metalness,gloss] of [['saddle',[.025,.03,.035],.2,.45],['tank',[.63,.025,.035],.7,.8],['steel',[.48,.55,.61],.9,.88],['dial',[.92,.94,.9],.1,.5]]){
  const m=new pc.StandardMaterial();m.diffuse=new pc.Color(...color);m.metalness=metalness;m.gloss=gloss;m.useMetalness=true;m.update();materials[key]=m;
 }
 function shape(parent,name,type,position,scale,material,rotation=[0,0,0]){
  const e=new pc.Entity(name);e.addComponent('render',{type,material:materials[material]});parent.addChild(e);e.setLocalPosition(...position);e.setLocalScale(...scale);e.setLocalEulerAngles(...rotation);return e;
 }
 shape(fallback,'Mounting saddle','box',[0,.13,0],[.34,.048,.20],'saddle');
 shape(fallback,'Red pressure vessel','capsule',[-.02,.225,0],[.135,.28,.135],'tank',[0,0,90]);
 for(const x of [-.09,.06])shape(fallback,'Tank retention strap','box',[x,.225,0],[.022,.138,.152],'saddle');
 shape(fallback,'Valve head','cylinder',[.125,.225,0],[.056,.06,.056],'steel',[0,0,90]);
 shape(fallback,'Pressure gauge rim','cylinder',[.125,.268,.046],[.056,.02,.056],'steel',[90,0,0]);
 shape(fallback,'Pressure gauge face','cylinder',[.125,.268,.059],[.044,.005,.044],'dial',[90,0,0]);
 shape(fallback,'Pressure gauge needle','box',[.125,.273,.063],[.003,.017,.003],'tank',[0,0,-30]);
 const turret=new pc.Entity('Pitchable nozzle');fallback.addChild(turret);turret.setLocalPosition(.12,.312,0);
 shape(turret,'Nozzle barrel','cylinder',[0,0,-.085],[.036,.18,.036],'steel',[90,0,0]);
 shape(turret,'Dark nozzle opening','cylinder',[0,0,-.178],[.026,.008,.026],'saddle',[90,0,0]);
 const tip=new pc.Entity('Nozzle outlet');turret.addChild(tip);tip.setLocalPosition(0,0,-.185);
 let enabled=false,visible=false,display=false,lastTarget=[0,0,0],lastSpray=null;
 let payload=null,metadata=null,loading=null;
 const tipWorld=new pc.Vec3();
 function syncView(){
  root.enabled=enabled&&visible;
  if(payload)payload.enabled=display;
  fallback.enabled=!payload||!display;
  spray.setVisible(enabled&&visible);
 }
 function syncOrigin(){
  if(!lastSpray)return;
  const origin=payload&&display?root.getWorldTransform().transformPoint(tipWorld):tip.getPosition();
  spray.update({...lastSpray,origin:[origin.x,origin.y,origin.z],targetPosition:lastTarget});
 }
 async function attach(){
  if(!app)return false;
  const loaded=await loadDisplayPayload(async()=>{
   const response=await fetch(baseUrl+'/go2_fire_payload.json');
   if(!response.ok)throw Error('payload metadata unavailable');
   return response.json();
  },()=>new Promise((resolve,reject)=>app.assets.loadFromUrl(baseUrl+'/go2_fire_payload.glb','container',
   (error,asset)=>error?reject(error):resolve(asset?.resource?.instantiateRenderEntity()))));
  if(!loaded)return false;
  metadata=loaded.metadata;payload=loaded.entity;
  payload.name='Textured Go2 fire payload';root.addChild(payload);
  // Two low-profile adapters mate the scan's sloping mounting plate to the Go2 back.
  shape(payload,'Rear rail adapter','box',[-.125,.071,0],[.042,.027,.056],'saddle');
  shape(payload,'Front rail adapter','box',[.115,.09,0],[.032,.019,.050],'saddle');
  tipWorld.set(...metadata.nozzleTip);
  syncView();return true;
 }
 return {root,get metadata(){return metadata;},loadPayload(){return loading??=attach();},
  setEnabled(value){enabled=value;syncView();if(!value){lastSpray=null;spray.reset();}},
  setVisible(value,isDisplay=true){
   const changed=display!==isDisplay||visible!==value;
   visible=value;display=isDisplay;syncView();if(changed&&visible)syncOrigin();
  },
  update({active,robotPose,targetPosition,simTime,doseProgress=0}){
   if(!enabled)return;
   if(active&&targetPosition){turret.lookAt(new pc.Vec3(...targetPosition));lastTarget=[...targetPosition];}
   else turret.setLocalEulerAngles(0,-90,0);
   lastSpray={active:active&&Boolean(targetPosition),simTime};syncOrigin();
   root.tags.remove('spraying');if(active)root.tags.add('spraying');
   root.showcaseProgress={robotPose,doseProgress};
  },reset(){lastSpray=null;spray.reset();turret.setLocalEulerAngles(0,-90,0);}};
}
