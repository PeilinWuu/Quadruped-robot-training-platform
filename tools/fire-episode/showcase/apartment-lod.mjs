// Usage: node apartment-lod.mjs SOURCE.glb INDEX_CACHE [meshoptimizer module path]
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
const [source, cache, modulePath] = process.argv.slice(2);
const {MeshoptSimplifier: opt} = await import(modulePath ? pathToFileURL(modulePath) : 'meshoptimizer');
await opt.ready;
const file = fs.readFileSync(source);
const jsonEnd = 20 + file.readUInt32LE(12), doc = JSON.parse(file.subarray(20,jsonEnd));
const bin = file.subarray(jsonEnd + 8);
function read(id) {
  const a = doc.accessors[id], view = doc.bufferViews[a.bufferView];
  const offset = (a.byteOffset || 0) + (view.byteOffset || 0);
  const T = ({5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType];
  const dim=({VEC2:2,VEC3:3,SCALAR:1})[a.type], stride=(view.byteStride || dim*T.BYTES_PER_ELEMENT)/T.BYTES_PER_ELEMENT;
  const values=new T(bin.buffer,bin.byteOffset+offset,(a.count-1)*stride+dim);
  if(stride===dim) return values;
  const result=new T(a.count*dim);
  for(let i=0;i<a.count;i++) for(let j=0;j<dim;j++) result[i*dim+j]=values[i*stride+j];
  return result;
}
fs.mkdirSync(cache,{recursive:true});
for (const [id,mesh] of doc.meshes.entries()) {
  if (mesh.primitives.length!==1) throw Error('Unexpected primitive count');
  const p=mesh.primitives[0], pos=read(p.attributes.POSITION), idx=new Uint32Array(read(p.indices));
  const uv=read(p.attributes.TEXCOORD_0);
  const structure=/^Plane\.00|tapete_sala/.test(mesh.name);
  for (const [level,ratio,min] of [['render',.086,60],['depth',.008,14]]) {
    const keepRatio=level==='depth' && [73,80,81].includes(id) ? .086 : ratio;
    const target = 3*Math.max(min,Math.round(idx.length/3*keepRatio));
    let out=idx;
    if (target<idx.length && !structure) {
      [out]= level==='render'
        ? opt.simplifyWithAttributes(idx,pos,3,uv,2,[.05,.05],null,target,.08,['Permissive'])
        : opt.simplify(idx,pos,3,target,.12,['Permissive']);
      if(out.length>target*1.35){
        const [alt]=opt.simplifySloppy(idx,pos,3,null,target,.09);
        if(alt.length>=3 && alt.length<out.length) out=alt;
      }
      if(!out.length) out=idx;
    }
    fs.writeFileSync(cache+'/'+level+'-'+id+'.idx',Buffer.from(out.buffer,out.byteOffset,out.byteLength));
  }
}
