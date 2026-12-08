import * as pc from 'playcanvas';
// Display-only equipment. All inputs are poses, action progress and public target geometry.
export function createExtinguisherRig(robotRoot,spray){
 const root=new pc.Entity('Back-mounted fire extinguisher');robotRoot.addChild(root);
 const materials={};
 for(const [key,color,metalness,gloss] of [['saddle',[.025,.03,.035],.2,.45],['tank',[.63,.025,.035],.7,.8],['steel',[.48,.55,.61],.9,.88],['dial',[.92,.94,.9],.1,.5]]){
  const m=new pc.StandardMaterial();m.diffuse=new pc.Color(...color);m.metalness=metalness;m.gloss=gloss;m.useMetalness=true;m.update();materials[key]=m;
 }
 function shape(parent,name,type,position,scale,material,rotation=[0,0,0]){
  const e=new pc.Entity(name);e.addComponent('render',{type,material:materials[material]});parent.addChild(e);e.setLocalPosition(...position);e.setLocalScale(...scale);e.setLocalEulerAngles(...rotation);return e;
 }
 shape(root,'Mounting saddle','box',[0,.13,0],[.34,.048,.20],'saddle');
 shape(root,'Red pressure vessel','capsule',[-.02,.225,0],[.135,.28,.135],'tank',[0,0,90]);
 for(const x of [-.09,.06])shape(root,'Tank retention strap','box',[x,.225,0],[.022,.138,.152],'saddle');
 shape(root,'Valve head','cylinder',[.125,.225,0],[.056,.06,.056],'steel',[0,0,90]);
 shape(root,'Pressure gauge rim','cylinder',[.125,.268,.046],[.056,.02,.056],'steel',[90,0,0]);
 shape(root,'Pressure gauge face','cylinder',[.125,.268,.059],[.044,.005,.044],'dial',[90,0,0]);
 shape(root,'Pressure gauge needle','box',[.125,.273,.063],[.003,.017,.003],'tank',[0,0,-30]);
 const turret=new pc.Entity('Pitchable nozzle');root.addChild(turret);turret.setLocalPosition(.12,.312,0);
 shape(turret,'Nozzle barrel','cylinder',[0,0,-.085],[.036,.18,.036],'steel',[90,0,0]);
 shape(turret,'Dark nozzle opening','cylinder',[0,0,-.178],[.026,.008,.026],'saddle',[90,0,0]);
 const tip=new pc.Entity('Nozzle outlet');turret.addChild(tip);tip.setLocalPosition(0,0,-.185);
 let enabled=false,lastTarget=[0,0,0];
 return {root,setEnabled(value){enabled=value;root.enabled=value;if(!value)spray.reset();},setVisible(value){root.enabled=enabled&&value;spray.setVisible(enabled&&value);},
  update({active,robotPose,targetPosition,simTime,doseProgress=0}){
   if(!enabled)return;
   if(active&&targetPosition){turret.lookAt(new pc.Vec3(...targetPosition));lastTarget=[...targetPosition];}
   else turret.setLocalEulerAngles(0,-90,0); // Go2's local forward direction is +X.
   const origin=tip.getPosition();
   spray.update({active:active&&Boolean(targetPosition),origin:[origin.x,origin.y,origin.z],targetPosition:lastTarget,simTime});
   root.tags.remove('spraying');if(active)root.tags.add('spraying');
   // Keep pose/progress in the presentation object only; they never feed the policy.
   root.showcaseProgress={robotPose,doseProgress};
  },reset(){spray.reset();turret.setLocalEulerAngles(0,-90,0);}};
}
