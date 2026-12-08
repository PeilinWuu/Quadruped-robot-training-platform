// Shared by the renderer and tests; no PlayCanvas dependency or environment truth.
export function validateSprayMetadata(meta){
 if(meta?.schema!=='houdini-pyro-browser-v1'||meta.renderProfile!=='showcase-spray-v1'||
  meta.coordinateSpace!=='nozzle-local-positive-z'||meta.emission!==false||meta.loop!==true||
  !Array.isArray(meta.dimensions)||meta.dimensions.length!==3||meta.dimensions.some(n=>!Number.isInteger(n)||n<2||n>256)||
  !Number.isFinite(meta.fps)||meta.fps<=0||meta.fps>60||!Array.isArray(meta.frames)||!meta.frames.length||
  meta.frames.some(f=>!/^frame_\d{3}\.bin$/.test(f.file)||!/^[a-f0-9]{64}$/.test(f.sha256))||
  !Array.isArray(meta.fieldScales)||meta.fieldScales.length!==3||meta.fieldScales.some(n=>!Number.isFinite(n)||n<=0)||
  !Number.isFinite(meta.nominalLength)||meta.nominalLength<=0)throw Error('invalid showcase spray metadata');
 for(const key of ['worldLower','worldUpper'])if(!Array.isArray(meta[key])||meta[key].length!==3||!meta[key].every(Number.isFinite))throw Error('invalid spray bounds');
 if(meta.worldUpper.some((v,i)=>v<=meta.worldLower[i]))throw Error('invalid spray bounds');
 return meta.dimensions.reduce((a,b)=>a*b,4);
}
export function sprayEnvelope({active,simTime,lastActiveTime}){
 return active?1:Number.isFinite(lastActiveTime)?Math.max(0,1-(simTime-lastActiveTime)/.4):0;
}
