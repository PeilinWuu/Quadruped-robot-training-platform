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

export function modernCamera(episode,y,geometry,trackingShot){
 const [x,z]=episode.robot, fire=episode.ood.sourcePosition;
 if(episode.pending?.type==='moveTo'&&!episode.visualTargetRegistration)
  return trackingShot(episode.robot,y,[Math.cos(episode.heading),-Math.sin(episode.heading)],geometry);
 if(episode.pending?.type==='suppress'||episode.done)
  {const length=Math.hypot(fire[0]-x,fire[2]-z)||1;
   return trackingShot(episode.robot,y,[(fire[0]-x)/length,(fire[2]-z)/length],geometry,fire);}
 return {position:[-2.10,1.60,2.66],target:[fire[0],.56,fire[2]]};
}
