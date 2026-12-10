"""Build both LODs from apartment-lod.mjs index selections; all positions in world metres."""
import argparse
from copy import deepcopy
from io import BytesIO
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'outputs/fire_demo_showcase/scenes/modern_apartment'
SOURCE = Path(r'D:\UserData\Downloads\modern_apartment.glb')
URL = 'https://sketchfab.com/3d-models/modern-apartment-1fbb649cd6624f2bb7b7d6e30c6533a5'
DT = {5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}
DIMS = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
SPLITS = {73:'CoffeeTable_Wood',80:'SofaAccentPillow_A',81:'SofaAccentPillow_B'}


def split_faces(i,centres):
    # These source slots contain disjoint objects sharing one material. The large
    # empty gap between components makes the partitions stable across both LODs.
    if i==73:return (centres[:,0]<-3.4)&(centres[:,2]>1.85)
    return centres[:,1]>.20


def read(path):
    raw = path.read_bytes()
    end = 20 + struct.unpack_from('<I',raw,12)[0]
    return json.loads(raw[20:end]), memoryview(raw)[end+8:]


def array(doc, data, key):
    a=doc['accessors'][key]
    v=doc['bufferViews'][a['bufferView']]
    dt=np.dtype(DT[a['componentType']])
    dim=DIMS[a['type']]
    return np.ndarray((a['count'],dim),dt,data,v.get('byteOffset',0)+a.get('byteOffset',0),
                      strides=(v.get('byteStride',dim*dt.itemsize),dt.itemsize))


def matrices(doc):
    result={}
    def walk(i,parent):
        n=doc['nodes'][i]
        assert not any(k in n for k in ('scale','translation','rotation'))
        m=parent@np.reshape(n.get('matrix',np.eye(4)),(4,4)).T
        if 'mesh' in n:
            assert n['mesh'] not in result
            result[n['mesh']]=(m,i)
        for c in n.get('children',[]): walk(c,m)
    for i in doc['scenes'][0]['nodes']: walk(i,np.eye(4))
    return result


class Writer:
    def __init__(self,doc):
        self.doc=doc
        self.bin=bytearray()
        for key in ['bufferViews','accessors','meshes']: doc[key]=[]

    def view(self,data):
        self.bin.extend(b'\0'*(-len(self.bin)%4))
        views=self.doc['bufferViews']
        views.append(dict(buffer=0,byteOffset=len(self.bin),byteLength=len(data)))
        self.bin.extend(data)
        return len(views)-1

    def attr(self,values,ct,typ):
        values=values.astype(DT[ct])
        a=dict(bufferView=self.view(values.tobytes()),count=len(values),type=typ,componentType=ct)
        if typ=='VEC3':
            a.update(min=values.min(0).tolist(),max=values.max(0).tolist())
        self.doc['accessors'].append(a)
        return len(self.doc['accessors'])-1

    def finish(self,path):
        self.doc['buffers']=[dict(byteLength=len(self.bin))]
        self.bin.extend(b'\0'*(-len(self.bin)%4))
        js=json.dumps(self.doc,separators=(',',':'),ensure_ascii=False).encode()
        js+=b' '*(-len(js)%4)
        path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(js)+len(self.bin),len(js),b'JSON')+
                         js+struct.pack('<I4s',len(self.bin),b'BIN\0')+self.bin)


def build(source=SOURCE):
    doc,data=read(source)
    transforms=matrices(doc)
    floor=next(i for i,m in enumerate(doc['meshes']) if m['name'].startswith('Plane.002_Marble 015'))
    m=transforms[floor][0]
    local=array(doc,data,doc['meshes'][floor]['primitives'][0]['attributes']['POSITION'])
    floor_top=float(np.max(local@m[1,:3]+m[1,3]))
    for level in ['render','depth']:
        result={k:deepcopy(doc[k]) for k in ['asset','nodes','scenes','scene'] if k in doc}
        writer=Writer(result)
        if level=='render':
            for k in ['materials','samplers','textures','extensionsUsed','extensionsRequired']:
                if k in doc: result[k]=deepcopy(doc[k])
            result.setdefault('extensionsUsed',[]).append('EXT_texture_webp')
            result.setdefault('extensionsRequired',[]).append('EXT_texture_webp')
            result['images']=[]
            for im in doc['images']:
                v=doc['bufferViews'][im['bufferView']]
                start=v.get('byteOffset',0)
                image=Image.open(BytesIO(data[start:start+v['byteLength']]))
                image.thumbnail((1024,1024),Image.Resampling.LANCZOS)
                encoded=BytesIO()
                image.save(encoded,format='WEBP',quality=93,method=4)
                result['images'].append(dict(mimeType='image/webp',bufferView=writer.view(encoded.getvalue()),name=im.get('name','')))
            for tex in result['textures']:
                tex.setdefault('extensions',{})['EXT_texture_webp']={'source':tex.pop('source')}
        for node in result['nodes']: node.pop('matrix',None)
        source_count=len(doc['meshes'])
        for out_id,i in enumerate(list(range(source_count))+list(SPLITS)):
            mesh=doc['meshes'][i]
            matrix,node=transforms[i]
            p=mesh['primitives'][0]
            faces=np.fromfile(OUT/'.lod'/f'{level}-{i}.idx',dtype='<u4').reshape(-1,3)
            if i in SPLITS:
                src=array(doc,data,p['attributes']['POSITION'])
                centres=src[faces].mean(axis=1)@matrix[:3,:3].T+matrix[:3,3]
                centres[:,1]-=floor_top
                mask=split_faces(i,centres)
                faces=faces[mask if out_id>=source_count else ~mask]
            if np.linalg.det(matrix[:3,:3])<0: faces=faces[:,[0,2,1]]
            used,indices=np.unique(faces,return_inverse=True)
            attrs={}
            for name,key in p['attributes'].items():
                if level=='depth' and name!='POSITION': continue
                values=array(doc,data,key)[used].copy()
                if name=='POSITION':
                    values=values@matrix[:3,:3].T+matrix[:3,3]
                    values[:,1]-=floor_top
                    if i==floor: values[np.abs(values[:,1])<.0004,1]=0
                elif name in ('NORMAL','TANGENT'):
                    linear=np.linalg.inv(matrix[:3,:3]) if name=='NORMAL' else matrix[:3,:3].T
                    v=values[:,:3]@linear
                    values[:,:3]=v/np.maximum(1e-12,np.linalg.norm(v,axis=1,keepdims=True))
                    if name=='TANGENT': values[:,3]*=np.sign(np.linalg.det(matrix[:3,:3]))
                attrs[name]=writer.attr(values,5126,doc['accessors'][key]['type'])
            prim=dict(attributes=attrs,indices=writer.attr(indices.ravel(),5123 if len(used)<65536 else 5125,'SCALAR'))
            if level=='render': prim['material']=p['material']
            name=mesh['name'] if out_id<source_count else 'CouchSet_'+SPLITS[i]
            extras={'semanticId':f'm{out_id:03}','sourceMesh':i}
            if out_id<source_count:
                result['nodes'][node]['extras']=extras
            else:
                result['nodes'][node].setdefault('children',[]).append(len(result['nodes']))
                result['nodes'].append(dict(name=name,mesh=out_id,extras=extras))
            result['meshes'].append(dict(name=name,primitives=[prim]))
        path=OUT/f'modern_apartment_{level}.glb'
        writer.finish(path)
        print(level,path.stat().st_size,flush=True)
    (OUT/'ATTRIBUTION.txt').write_text(f'Modern Apartment by Visthétique (CC-BY 4.0)\n{URL}\nhttps://creativecommons.org/licenses/by/4.0/\nChanges: world-space metre/Y-up bake, living floor leveled (<0.4 mm), two mesh LODs, textures resized and converted, derivative semantic annotations.\n',encoding='utf8')
    return floor_top


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path,nargs='?',default=SOURCE)
    print('Floor origin',build(parser.parse_args().source))
