// Convert actual local segmenter output into a compact, inspectable observation.
// This is a measurement adapter, not a fire-state classifier or policy.
export function summarizeSegmentation(result){
 if(!result||!Number.isInteger(result.width)||!Number.isInteger(result.height)||!Array.isArray(result.regions))throw Error('invalid-segmentation-result');
 const regions=result.regions.map((region,index)=>{
  if(!Number.isFinite(region.confidence)||!Array.isArray(region.polygon)||region.polygon.length<3)throw Error('invalid-segmentation-region');
  const points=region.polygon.map(p=>{
   if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[1]<0||p[0]>result.width||p[1]>result.height)throw Error('invalid-segmentation-point');
   return p;
  });
  let twiceArea=0,cx=0,cy=0;
  for(let i=0;i<points.length;i++){const [x,y]=points[i],[nx,ny]=points[(i+1)%points.length],cross=x*ny-nx*y;twiceArea+=cross;cx+=(x+nx)*cross;cy+=(y+ny)*cross;}
  const area=Math.abs(twiceArea)/2;
  return {index,confidence:region.confidence,areaPixels:area,areaFraction:area/(result.width*result.height),
   centroid:Math.abs(twiceArea)>1e-9?[cx/(3*twiceArea),cy/(3*twiceArea)]:[points.reduce((s,p)=>s+p[0],0)/points.length,points.reduce((s,p)=>s+p[1],0)/points.length],polygon:points};
 });
 return {schema:'local-rgb-segmentation-v1',model:result.model,device:result.device,width:result.width,height:result.height,
  inferenceMs:result.inferenceMs,regionCount:regions.length,maxConfidence:regions.length?Math.max(...regions.map(r=>r.confidence)):null,
  summedPolygonAreaFraction:regions.reduce((s,r)=>s+r.areaFraction,0),regions,
  interpretation:'YOLO 可见火焰分割候选；不判断火情类别、目标身份或处置结果。'};
}

export function makePerceptionRecord({episodeId,observationId,captureTick,simTime,sensorId,result}){
 if(!episodeId||!observationId||!Number.isInteger(captureTick)||!Number.isFinite(simTime)||!['fixed-rgb','robot-rgb'].includes(sensorId))throw Error('invalid-perception-provenance');
 return {episodeId,observationId,captureTick,simTime,sensorId,source:'actual-local-model-inference',...summarizeSegmentation(result)};
}
