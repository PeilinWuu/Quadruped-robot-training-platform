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
 shape(root,'Mounting saddle','box',[0,.13,0],[.43,.06,.24],'saddle');
 shape(root,'Red pressure vessel','capsule',[-.035,.25,0],[.17,.39,.17],'tank',[0,0,90]);
 for(const x of [-.13,.09])shape(root,'Tank retention strap','box',[x,.25,0],[.028,.17,.19],'saddle');
 shape(root,'Valve head','cylinder',[.18,.25,0],[.07,.075,.07],'steel',[0,0,90]);
 shape(root,'Pressure gauge rim','cylinder',[.18,.30,.055],[.07,.025,.07],'steel',[90,0,0]);
 shape(root,'Pressure gauge face','cylinder',[.18,.30,.071],[.055,.005,.055],'dial',[90,0,0]);
 shape(root,'Pressure gauge needle','box',[.18,.306,.076],[.003,.021,.003],'tank',[0,0,-30]);
 const turret=new pc.Entity('Pitchable nozzle');root.addChild(turret);turret.setLocalPosition(.17,.36,0);
 shape(turret,'Nozzle barrel','cylinder',[0,0,-.10],[.045,.22,.045],'steel',[90,0,0]);
 shape(turret,'Dark nozzle opening','cylinder',[0,0,-.214],[.033,.008,.033],'saddle',[90,0,0]);
 const tip=new pc.Entity('Nozzle outlet');turret.addChild(tip);tip.setLocalPosition(0,0,-.22);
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
