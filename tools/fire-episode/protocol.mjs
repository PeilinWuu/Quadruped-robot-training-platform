// Provider-independent boundary. No HTTP client, credentials, or model dependency.
export const PROTOCOL='fire-policy-v2';
export const SENSOR_IDS=['fixed-rgb','robot-rgb','robot-thermal'];
export const MAP={targets:[{id:'tv',semantic:'television'},{id:'stove',semantic:'cooking-burner'}],viewpoints:['start','inspect','operate','side','kitchen'],skills:{tv:'operate',stove:'kitchen'},thermalScale:'relative 0..1; not Celsius',normalObservationWindow:12};
const own=(v,k)=>Object.prototype.hasOwnProperty.call(v,k);
const select=(v,keys)=>Object.fromEntries(keys.filter(k=>own(v,k)).map(k=>[k,structuredClone(v[k])]));
export function validateAction(a){
 if(!a||typeof a!=='object'||Array.isArray(a))return 'action-must-be-object';
 const schemas={moveTo:['type','viewpoint'],wait:['type','duration'],suppress:['type','target','duration'],report:['type','conclusion'],stop:['type']};
 const keys=typeof a.type==='string'&&own(schemas,a.type)?schemas[a.type]:null;
 if(!keys||Object.keys(a).some(k=>!keys.includes(k))||keys.some(k=>!own(a,k)))return 'invalid-action-fields';
 if(a.type==='moveTo'&&!MAP.viewpoints.includes(a.viewpoint))return 'unknown-viewpoint';
 if(a.type==='suppress'&&!MAP.targets.some(t=>t.id===a.target))return 'unknown-target';
 if(own(a,'duration')&&(!Number.isFinite(a.duration)||a.duration<=0||a.duration>60))return 'invalid-duration';
 if(a.type==='report'&&!['normal','controlled','unresolved'].includes(a.conclusion))return 'invalid-conclusion';
 return null;
}
export function policyInput(proprioception,packets,history=[],{includeCues=false}={}){
 const robot=select(proprioception,['tick','simTime','robot','heading','resources','busy','done','activeTask','lastAction']);
 if(robot.activeTask!==undefined&&robot.activeTask!==null){
  const t=robot.activeTask;
  if(!t||typeof t!=='object'||Array.isArray(t)||typeof t.type!=='string'||t.type.length>24||
   (t.viewpoint!==undefined&&typeof t.viewpoint!=='string')||(t.target!==undefined&&typeof t.target!=='string')||
   (t.remainingTicks!==undefined&&(!Number.isInteger(t.remainingTicks)||t.remainingTicks<0))||
   (t.taskId!==undefined&&(typeof t.taskId!=='string'||t.taskId.length>180))||
   (t.elapsedTicks!==undefined&&(!Number.isInteger(t.elapsedTicks)||t.elapsedTicks<0))||
   (t.maxDurationTicks!==undefined&&(!Number.isInteger(t.maxDurationTicks)||t.maxDurationTicks<1||t.maxDurationTicks>1200)))throw Error('invalid active executor task');
  robot.activeTask=select(t,['type','viewpoint','target','remainingTicks','taskId','elapsedTicks','maxDurationTicks']);
 }
 if(robot.lastAction)robot.lastAction=select(robot.lastAction,['ok','reason','action','used']);
 const sensors=packets.map(p=>{
  const out=select(p,['sensorId','tick','simTime','valid','unavailableReason','width','height','pose','fov','near','far','projectionMatrix','viewMatrix','image','model']);
  if(!SENSOR_IDS.includes(p.sensorId)||p.tick>robot.tick||p.simTime>robot.simTime)throw Error('invalid sensor time/id');
  out.ageSeconds=robot.simTime-p.simTime;
  if(out.image&&typeof out.image==='object')out.image=select(out.image,['file','sha256','bytes']);
  if(!p.valid){out.image=null;if(includeCues)out.cues={};}
  else if(includeCues){out.cues={};for(const target of ['tv','stove'])if(p.cues?.[target])out.cues[target]=select(p.cues[target],['visible','visiblePixels','hotFraction','meanHeat','changeFraction','warmChangeFraction','blueChangeFraction','warmFraction','blueFraction']);}
  return out;
 });
 return {protocol:PROTOCOL,map:structuredClone(MAP),proprioception:robot,packets:sensors,
  history:history.slice(-20).map(h=>({tick:h.tick,action:select(h.action,['type','viewpoint','target','duration','conclusion']),result:h.result?select(h.result,['ok','reason','action','used']):null}))};
}
