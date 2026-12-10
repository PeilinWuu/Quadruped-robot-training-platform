"""Material-slot catalog and surface proximity in normalized apartment space."""
import json
import numpy as np
import trimesh
from scipy.spatial import cKDTree
from prepare_modern_apartment import OUT,SOURCE,read,array,matrices,SPLITS,split_faces

FAB,WOOD,INERT='fabric_fast','wood_paper','non_combustible'
def classify(group,mat):
    g=group.lower()
    m=mat.lower()
    role={'plane.004':'bedroom_built_in','plane.007':'kitchen_cabinet','couchset':'living_seating_accessory',
          'hobs.001':'kitchen_hob','bed':'bed','bedroomwardrobes':'wardrobe','bookcase':'bookshelf',
          'diningtable.001':'dining_table','beddecors':'bedside_decor','plants':'plant','flower':'plant',
          'baseboard':'baseboard','door.001':'door','enterancedoor':'entrance_door','windows':'window_frame',
          'hood':'range_hood','sink':'sink','toilet':'bathroom_fixture','shoerack':'shoe_rack',
          'curtatins':'curtain','zebra curtains':'blind','kitchenblind':'blind','bathroomfurnitures':'bathroom_fixture',
          'bathroomwashing':'laundry_fixture','kdecor':'kitchen_accessory','office+desk':'office_desk',
          'oficedecors':'office_decor','oven.001':'oven','refrigator.001':'refrigerator','paintings':'framed_art',
          'dishwasher.001':'dishwasher','bedroomrug':'bedroom_rug','coffee+maker':'coffee_maker'}.get(g,g.replace('.001','').replace(' ','_'))
    if g=='plane.002':
        role={'white1':'ceiling','sprayedwalltexture':'wall_and_slab','marble_015':'floor','marble_014':'floor',
              'wood_floor_039':'floor','wood0035':'wall_panel','pavingstones128':'tile_cladding','gold':'metal_trim',
              'black.001':'shell_trim','1500':'wall_finish'}.get(m,'architectural_finish')
    if g=='couchset':
        if 'tapete' in m: return 'living_rug',FAB,'named rug texture and low slab'
        if m in ('material_2','material_9','material_1'):return 'sofa_cushion',FAB,'upholstered seating shape; art-material assumption'
        if m in ('material_5','material_10.002'):return 'sofa_frame',WOOD,'base below upholstery; core material inferred, review'
        if 'wood' in m:return 'coffee_table_and_seating_wood',WOOD,'wood slot shared by central table and chair bases'
        if 'glass' in m:return 'coffee_table_glass',INERT,'glass slot at central table'
        if 'folha' in m or 'caule' in m:return 'ornamental_plant',INERT,'decor; composition unknown, disabled'
        if m=='black':return 'floor_lamp',INERT,'tall thin assembly; material inferred'
        return 'lounge_chair',FAB,'upholstered chair cluster; material inferred, review'
    if g=='curtatins' and m!='black' or g=='zebra curtains' and m=='tecido':return 'curtain',FAB,'cloth panel or blind slats'
    if any(k in m for k in ('fabric','tecido','carpet','plain_grey','plain_natural')) or g=='bed' and m in ('cream','white1','darkgray'):
        return role,FAB,'textile slot or inferred bedding'
    if 'wood' in m or 'book_spine' in m or 'cookbook' in m or 'blueprint' in m:return role,WOOD,'wood grain or printed paper material'
    if any(k in m for k in ('glass','chrome','metal','marble','aluminum','stone','gold','sprayedwall')) or role in ('floor','ceiling','toilet','kitchen_hob'):
        return ('glass' if role=='window_frame' and 'glass' in m else role),INERT,'mineral, glazing or metal surface'
    return role,INERT,'unverified finish; fuel disabled pending review'

def dump(name,data):
    (OUT/name).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')

def geometry(level):
    doc,data=read(OUT/f'modern_apartment_{level}.glb')
    meshes=[]
    for mesh in doc['meshes']:
        p=mesh['primitives'][0]
        meshes.append(trimesh.Trimesh(array(doc,data,p['attributes']['POSITION']),array(doc,data,p['indices']).reshape(-1,3),process=False))
    return doc,meshes

def catalog():
    doc,data=read(SOURCE)
    tr=matrices(doc)
    parent={child:n.get('name','') for n in doc['nodes'] for child in n.get('children',[])}
    rd,meshes=geometry('render')
    trees=[]; objects=[]
    for i,source_id in enumerate(list(range(len(doc['meshes'])))+list(SPLITS)):
        mesh,render=doc['meshes'][source_id],meshes[i]
        p=mesh['primitives'][0];mat=doc['materials'][p['material']]
        transform,node=tr[source_id]; name=rd['meshes'][i]['name']; group=parent[node]
        role,cls,evidence=classify(group,mat['name'])
        vertices=array(doc,data,p['attributes']['POSITION'])@transform[:3,:3].T+transform[:3,3]
        vertices[:,1]-=.22852915712449764
        faces=array(doc,data,p['indices']).reshape(-1,3)
        if source_id in SPLITS:
            mask=split_faces(source_id,vertices[faces].mean(axis=1))
            if i!=source_id:
                role,cls=('coffee_table',WOOD) if source_id==73 else ('sofa_cushion',FAB)
                evidence='separate connected component and shape; original material retained in GLB'
            elif i==73:
                role='lounge_chair_legs'
            faces=faces[mask if i!=source_id else ~mask]
        used,faces=np.unique(faces,return_inverse=True)
        vertices=vertices[used]
        faces=faces.reshape(-1,3)
        src=trimesh.Trimesh(vertices,faces,process=False)
        evidence_maps={}
        for field,value in dict(mat,**mat['pbrMetallicRoughness']).items():
            if isinstance(value,dict) and 'index' in value and 'Texture' in field:
                idx=doc['textures'][value['index']]['source']
                evidence_maps[field]=dict(image=idx,name=doc['images'][idx].get('name'),textureName=doc['textures'][value['index']].get('name'))
        horiz=np.abs(src.face_normals[:,1])>.99
        o=dict(id=f'm{i:03}',sourceNodeIndex=node,node=name,group=group,material=mat['name'],textureBindings=evidence_maps,semanticRole=role,
               flammabilityClass=cls,basis=evidence,worldAabb=src.bounds.round(6).tolist(),surfaceAreaM2=round(src.area,5),
               horizontalSurfaceM2=round(float(src.area_faces[horiz].sum()),5),sourceTriangles=len(faces),
               renderTriangles=len(render.faces),neighborsWithin1p5m=[])
        objects.append(o)
        # World-space witnesses on the display mesh, independent of disconnected AABBs.
        pts,_=trimesh.sample.sample_surface(render,max(100,min(7000,int(render.area*250))),seed=i)
        corners=render.vertices[::max(1,len(render.vertices)//4000)]
        trees.append(cKDTree(np.vstack([pts,corners])))
    adj=[]
    for i,a in enumerate(objects):
        alo,ahi=np.array(a['worldAabb'])
        for k in range(i):
            blo,bhi=np.array(objects[k]['worldAabb'])
            if np.linalg.norm(np.maximum(0,np.maximum(alo-bhi,blo-ahi)))>1.501:continue
            ti,tk=trees[i],trees[k]
            ds,ix=ti.query(tk.data,distance_upper_bound=1.500001)
            j=int(np.argmin(ds))
            if ds[j]>1.5:continue
            d=round(float(ds[j]),5)
            a['neighborsWithin1p5m'].append([objects[k]['id'],d])
            objects[k]['neighborsWithin1p5m'].append([a['id'],d])
            sofa_ids={78,79,80,81,82,242,243}
            if (i in sofa_ids)!=(k in sofa_ids):
                other,sofa=(k,i) if i in sofa_ids else (i,k)
                if objects[other]['flammabilityClass']!=INERT:
                    adj.append(dict(other=objects[other]['id'],sofa=objects[sofa]['id'],distanceUpperBoundM=d,
                                    witnessXYZ=[ti.data[ix[j]].round(5).tolist(),tk.data[j].round(5).tolist()],witnessOrder=[a['id'],objects[k]['id']]))
    nearest={}
    for edge in sorted(adj,key=lambda e:e['distanceUpperBoundM']):
        nearest.setdefault(edge['other'],edge)
    dump('scene_semantics.json',dict(units='m',frame='world +Y up; living floor y=0',objects=objects,
         materialBasis='Artist-facing material classes for this digital asset. Uncertain finishes have no fuel by default.',
         adjacencyMethod='Deterministic surface witnesses on render triangles; 3D distance upper bounds, not AABB gaps. Includes disconnected furniture parts only at actual nearby samples.',
         sofaNeighborEdges=list(nearest.values())))
    print('sofa neighbors',[(x,objects[int(x[1:])]['semanticRole'],e['distanceUpperBoundM']) for x,e in nearest.items()])
    return objects

if __name__=='__main__': catalog()
