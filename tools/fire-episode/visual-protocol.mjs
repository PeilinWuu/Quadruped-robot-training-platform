import {policyInput,validateAction as fixedValidate,SENSOR_IDS} from './protocol.mjs';
export const PROTOCOL='fire-policy-visual-v1';
const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1);
const exact=(a,keys)=>a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===keys.length&&keys.every(k=>Object.hasOwn(a,k));
export function validateVisualAction(a,observation){
 if(a?.type!=='visualMove')return a?.type==='moveTo'?'named-waypoints-disabled':fixedValidate(a);
 if(!exact(a,['type','observationId','sensorId','point','suspectedFire'])||typeof a.observationId!=='string'||a.observationId.length>160||!a.observationId.length||!['fixed-rgb','robot-rgb'].includes(a.sensorId)||!point(a.point))return 'invalid-visual-action';
 if(a.suspectedFire!==null&&(!exact(a.suspectedFire,['sensorId','point'])||!SENSOR_IDS.includes(a.suspectedFire.sensorId)||!point(a.suspectedFire.point)))return 'invalid-fire-hypothesis';
 if(observation){
  if(a.observationId!==observation.id||observation.tick!==observation.currentTick)return 'stale-visual-frame';
  if(!observation.packets.find(p=>p.sensorId===a.sensorId)?.valid)return 'sensor-unavailable';
 }
 return null;
}
export function visualInput(proprioception,packets,history,observationId){
 const out=policyInput(proprioception,packets,[]);
 out.protocol=PROTOCOL;out.observationId=observationId;
 out.map={targets:[{id:'tv',semantic:'television'},{id:'stove',semantic:'cooking burner'}],normalObservationWindow:12,
  thermalScale:'relative 0..1, not Celsius',navigation:'Select a visible floor pixel in current RGB. No destination catalog.',
  executorDependencies:['simulated opaque-surface depth','known camera pose','precomputed full navigation grid'],
  limits:{snapMeters:.45,pathMeters:6},skills:{minimumDistance:.8,maximumDistance:1.6,scope:'abstract suppression with executor-only known-target range and line of sight'}};
 out.history=history.slice(-20).map(h=>({tick:h.tick,action:structuredClone(h.action),result:h.result?{ok:h.result.ok,reason:h.result.reason,action:h.result.action,...(Number.isFinite(h.result.used)?{used:h.result.used}:{})}:null}));
 return out;
}
