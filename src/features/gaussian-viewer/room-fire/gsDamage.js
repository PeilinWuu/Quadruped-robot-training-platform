import * as pc from 'playcanvas';
import {createGsDeformation,gsDeformationGLSL} from './gsDeformation.js';

export async function createGsDamage(app,base){
 const response=await fetch(base+'damage.json');if(!response.ok)throw Error('Damage mapping unavailable');const meta=await response.json();
 async function read(file,hash){const response=await fetch(base+file);if(!response.ok)throw Error('Missing damage field');const b=await response.arrayBuffer();const h=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');if(h!==hash)throw Error('Damage field hash mismatch');return new Float32Array(b);}
 const mapping=await read('damage-map.bin',meta.mapHash),fuel=await read('damage-fuel.bin',meta.fuelHash);
 const motion=await createGsDeformation(app,meta,read);
 const [w,h]=meta.mapDimensions;const nodeWidth=128,nodeHeight=Math.ceil(meta.nodeCount/nodeWidth);
 const make=(width,height,name)=>new pc.Texture(app.graphicsDevice,{width,height,name,format:pc.PIXELFORMAT_R32F,mipmaps:false,minFilter:pc.FILTER_NEAREST,magFilter:pc.FILTER_NEAREST,addressU:pc.ADDRESS_CLAMP_TO_EDGE,addressV:pc.ADDRESS_CLAMP_TO_EDGE});
 const map=make(w,h,'SOG semantic damage mapping'),state=make(nodeWidth,nodeHeight,'Solid remaining occupancy');map.lock().set(mapping);map.unlock();
 const components=app.root.findComponents('gsplat');if(!components.length||components.some(c=>!c.unified))throw Error('Damage requires unified GS');
 const code=`uniform sampler2D uDamageMap;uniform sampler2D uDamageFuel;uniform float uDamageEnabled;
 float damageNode(){uint id=splat.index;return texelFetch(uDamageMap,ivec2(int(id%1024u),int(id/1024u)),0).r;}
 float remaining(float node){int id=int(node)-1;return texelFetch(uDamageFuel,ivec2(id%128,id/128),0).r;}
 ${motion?gsDeformationGLSL:'void modifySplatCenter(inout vec3 center){} void modifySplatRotationScale(vec3 originalCenter,vec3 modifiedCenter,inout vec4 rotation,inout vec3 scale){}'}
 void modifySplatColor(vec3 center,inout vec4 color){float node=damageNode();if(uDamageEnabled<.5||node<.5)return;float q=remaining(node);float charLevel=smoothstep(.025,.85,1.-q);color.rgb*=mix(vec3(1.),vec3(.14,.12,.10),charLevel);}`;
 for(const c of components){c.setWorkBufferModifier({glsl:code});for(const [k,v] of Object.entries({uDamageMap:map,uDamageFuel:state,uDamageEnabled:1,...motion?.parameters}))c.setParameter(k,v);}
 let previous=-1,mode='char';
 const invalidate=()=>{for(const c of components)c.workBufferUpdate=pc.WORKBUFFER_UPDATE_ONCE;};
 function seek(i){i=Math.max(0,Math.min(meta.frames-1,i));if(previous===i)return;previous=i;motion?.seek(i);const frame=Math.round(i),pixels=state.lock();pixels.fill(1);pixels.set(fuel.subarray(frame*meta.nodeCount,(frame+1)*meta.nodeCount));state.unlock();invalidate();}
 function setMode(value){if(value===mode)return;mode=value;for(const c of components)c.setParameter('uDamageEnabled',value==='off'?0:1);invalidate();}
 function dispose(){for(const c of components)c.setWorkBufferModifier(null);motion?.dispose();map.destroy();state.destroy();}
 seek(0);return {meta,seek,setMode,info:()=>meta.rows[Math.round(previous)],dispose};
}
