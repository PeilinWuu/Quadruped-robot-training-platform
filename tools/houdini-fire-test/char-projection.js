import * as pc from 'playcanvas';
export async function createCharProjection(app,layer,surfaceHash){
 const base='/houdini-assets/scene-fire/char-projection/';
 const meta=await(await fetch(base+'metadata.json')).json();
 if(meta.surfaceHash!==surfaceHash)throw Error('Char projection geometry mismatch');
 async function read(name,Type){const b=await(await fetch(base+name+'.bin')).arrayBuffer();const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');if(hash!==meta[name+'Hash'])throw Error('Char projection hash mismatch');return new Type(b);}
 const ids=await read('indices',Uint32Array),weights=await read('weights',Float32Array);
 const [w,h,d]=meta.dimensions,texture=new pc.Texture(app.graphicsDevice,{width:w,height:h*d,format:pc.PIXELFORMAT_RGBA8,mipmaps:false,minFilter:pc.FILTER_LINEAR,magFilter:pc.FILTER_LINEAR,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE});
 const components=app.root.findComponents('gsplat');
 if(!components.length||components.some(c=>!c.unified))throw Error('Gaussian char requires unified splat rendering');
 const code=`uniform sampler2D uSurfaceChar;uniform vec3 uCharLower;uniform vec3 uCharUpper;uniform vec3 uCharGrid;uniform float uCharEnabled;
 float charAt(vec3 uv){vec3 p=clamp(uv*uCharGrid-.5,vec3(0.),uCharGrid-1.);float z=floor(p.z);vec2 a=vec2((p.x+.5)/uCharGrid.x,(z*uCharGrid.y+p.y+.5)/(uCharGrid.y*uCharGrid.z));vec2 b=vec2(a.x,(min(z+1.,uCharGrid.z-1.)*uCharGrid.y+p.y+.5)/(uCharGrid.y*uCharGrid.z));return mix(texture2D(uSurfaceChar,a).r,texture2D(uSurfaceChar,b).r,fract(p.z));}
 void modifySplatCenter(inout vec3 center){}
 void modifySplatRotationScale(vec3 originalCenter,vec3 modifiedCenter,inout vec4 rotation,inout vec3 scale){}
 void modifySplatColor(vec3 center,inout vec4 color){vec3 uv=(center-uCharLower)/(uCharUpper-uCharLower);if(uCharEnabled>.5&&all(greaterThanEqual(uv,vec3(0.)))&&all(lessThanEqual(uv,vec3(1.))))color.rgb*=vec3(1.)-vec3(.55,.62,.67)*charAt(uv);}`;
 for(const c of components){c.setWorkBufferModifier({glsl:code});for(const [k,v] of Object.entries({uSurfaceChar:texture,uCharLower:meta.lower,uCharUpper:meta.upper,uCharGrid:meta.dimensions,uCharEnabled:1}))c.setParameter(k,v);}
 const entity=new pc.Entity('Gaussian surface char controller');let enabled=true;
 function invalidate(){for(const c of components)c.workBufferUpdate=pc.WORKBUFFER_UPDATE_ONCE;}
 function setEnabled(value){if(enabled===value)return;enabled=value;for(const c of components)c.setParameter('uCharEnabled',value?1:0);invalidate();}
 function update(burn){const pixels=texture.lock();for(let i=0;i<ids.length/4;i++){let value=0;for(let k=0;k<4;k++)value+=burn[ids[i*4+k]]*weights[i*4+k];pixels[i*4]=Math.round(value*255);pixels[i*4+3]=255;}texture.unlock();invalidate();}
 return {entity,update,setEnabled,depth(){},dispose(){for(const c of components){c.setWorkBufferModifier(null);for(const key of ['uSurfaceChar','uCharLower','uCharUpper','uCharGrid','uCharEnabled'])c.deleteParameter(key);}entity.destroy();texture.destroy();}};
}
