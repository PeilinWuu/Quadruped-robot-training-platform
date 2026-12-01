import * as pc from 'playcanvas';

// Optional offline poses. Static room-fire assets do not allocate these textures.
export async function createGsDeformation(app, meta, read) {
 const m=meta.motion;if(!m)return null;
 if(m.schema!=='gs-baked-deformation-v1'||m.frames!==meta.frames||m.width!==128)throw Error('Unsupported GS deformation');
 const [mapping,poses]=await Promise.all([read(m.mapFile,m.mapHash),read(m.posesFile,m.posesHash)]);
 if(mapping.length!==meta.mapDimensions[0]*meta.mapDimensions[1]||poses.length!==m.frames*m.count*12)throw Error('Invalid GS deformation length');
 const texture=(width,height,format,name)=>new pc.Texture(app.graphicsDevice,{width,height,format,name,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE});
 const map=texture(...meta.mapDimensions,pc.PIXELFORMAT_R32F,'GS deformation identity');map.lock().set(mapping);map.unlock();
 const state=[0,1,2].map(i=>texture(m.width,Math.ceil(m.count/m.width),pc.PIXELFORMAT_RGBA32F,'GS deformation '+i));
 let previous=-1;
 function seek(index){
  index=Math.max(0,Math.min(m.frames-1,index));if(index===previous)return;previous=index;
  const a=Math.floor(index),b=Math.min(a+1,m.frames-1),t=index-a;
  const pixels=state.map(tex=>tex.lock());
  for(let n=0;n<m.count;n++)for(let c=0;c<3;c++){
   const ia=(a*m.count+n)*12+c*4,ib=(b*m.count+n)*12+c*4;
   let norm=0;for(let k=0;k<4;k++){const value=poses[ia+k]*(1-t)+poses[ib+k]*t;pixels[c][n*4+k]=value;norm+=value*value;}
   if(c===1){norm=Math.sqrt(norm);for(let k=0;k<4;k++)pixels[c][n*4+k]/=norm;}
  }
  state.forEach(tex=>tex.unlock());
 }
 seek(0);
 return {seek,parameters:{uMotionMap:map,uMotionPosition:state[0],uMotionRotation:state[1],uMotionScale:state[2]},
  dispose(){map.destroy();state.forEach(tex=>tex.destroy());}};
}

export const gsDeformationGLSL=`
uniform sampler2D uMotionMap,uMotionPosition,uMotionRotation,uMotionScale;
float motionNode(){uint id=splat.index;return texelFetch(uMotionMap,ivec2(int(id%1024u),int(id/1024u)),0).r;}
ivec2 motionUV(float node){int id=int(node)-1;return ivec2(id%128,id/128);}
void modifySplatCenter(inout vec3 center){float n=motionNode();if(n>.5)center=texelFetch(uMotionPosition,motionUV(n),0).xyz;}
void modifySplatRotationScale(vec3 originalCenter,vec3 modifiedCenter,inout vec4 rotation,inout vec3 scale){
 float n=motionNode();if(n<.5)return;ivec2 uv=motionUV(n);
 rotation=normalize(texelFetch(uMotionRotation,uv,0));scale=texelFetch(uMotionScale,uv,0).xyz;
}`;
