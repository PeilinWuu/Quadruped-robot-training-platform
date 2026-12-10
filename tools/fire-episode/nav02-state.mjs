export const apartmentPass=(kind,pass)=>kind==='spectator'&&pass==='rgb';

export function groundHeight(sensor,robot){
 const hit=sensor.raycast([robot[0],.12,robot[1]],[0,-1,0],{near:.001,far:.27});
 if(!hit)return 0;
 return hit.position?.[1]??(.12-hit.distance);
}

// sourceTime is the environmental display clock. Once suppression succeeds it
// stops advancing. Cooling affects only emissive intensity, never the char frame.
export function surfacePlayback(fields,meta){
 return {frame:Math.min(meta.frames-1,Math.max(0,Math.floor(fields.sourceTime*meta.fps))),
  glow:Math.min(1,Math.max(0,fields.flame||fields.smoke*.35))};
}

export function modernCamera(episode,y){
 const [x,z]=episode.robot, fire=episode.ood.sourcePosition;
 if(episode.pending?.type==='moveTo'&&!episode.visualTargetRegistration)
  return {position:[x+Math.cos(episode.heading)*-.68,y+1.36,z+Math.sin(episode.heading)*.68],target:[x,y+.34,z]};
 if(episode.pending?.type==='suppress'||episode.done)
  return {position:[-1.58,1.68,2.45],target:[(x+fire[0])/2,.48,(z+fire[2])/2]};
 return {position:[-2.10,1.60,2.66],target:[fire[0],.56,fire[2]]};
}
