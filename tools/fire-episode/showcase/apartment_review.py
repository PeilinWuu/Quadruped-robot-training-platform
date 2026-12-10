"""Geometry audit and offline review page. Run after the LOD and semantic exports."""
from collections import deque
from html import escape
from io import BytesIO
from pathlib import Path
import hashlib
import json
import math
import numpy as np
import cv2
from scipy import ndimage
from PIL import Image,ImageDraw,ImageFont
import trimesh
from apartment_semantics import FAB,WOOD,INERT,OUT,dump,geometry
from prepare_modern_apartment import SOURCE,URL,read

CELL=.025
ORIGIN=np.array([-6.8,-1.75])
SIZE=(260,864)
DIST_MARGIN=CELL*math.sqrt(2)
COL={FAB:[226,100,66],WOOD:[225,172,71],INERT:[188,202,207]}
def gridpos(xz): return np.rint((np.asarray(xz)-ORIGIN)/CELL).astype(int)
def world(rc):return np.asarray(rc)[::-1]*CELL+ORIGIN
def point(xz,y):return np.array([xz[0],y,xz[1]])
def pixel(arr):return tuple(int(x) for x in arr)
def parts(ms):
    mesh=trimesh.util.concatenate(ms)
    ids=np.repeat(np.arange(len(ms)),[len(m.faces) for m in ms])
    return mesh,ids

def clip(poly,h,above):
    out=[]
    for prev,cur in zip(np.roll(poly,1,axis=0),poly):
        inside=(cur[1]>=h)==above; previn=(prev[1]>=h)==above
        if inside!=previn:out.append(prev+(cur-prev)*((h-prev[1])/(cur[1]-prev[1])))
        if inside:out.append(cur)
    return np.array(out)

def occupancy(meshes,objs):
    heights=np.full(SIZE,-100,np.float32)
    slabs=[]
    for i,m in enumerate(meshes):
        if objs[i]['semanticRole']=='floor':
            for t in m.triangles[abs(m.face_normals[:,1])>.97]:
                slabs.append((round(float(t[:,1].mean()),3),gridpos(t[:,[0,2]]).astype('int32')))
    for height,outline in sorted(slabs,key=lambda s:s[0]):
        cv2.fillConvexPoly(heights,outline,height)
    free=np.zeros(SIZE,bool)
    for height in np.unique(heights[heights>-1]):
        obstruction=np.zeros(SIZE,np.uint8)
        low,high=height+.035,height+.69
        for i,m in enumerate(meshes):
            if objs[i]['semanticRole'] in ('floor','living_rug','bedroom_rug'):continue
            tris=m.triangles
            for t in tris[(tris[:,:,1].max(1)>low)&(tris[:,:,1].min(1)<high)]:
                if t[:,1].min()<low:t=clip(t,low,True)
                if len(t)>0 and t[:,1].max()>high:t=clip(t,high,False)
                if len(t)>0:cv2.fillConvexPoly(obstruction,gridpos(t[:,[0,2]]).astype('int32'),1)
        free|=(heights==height)&(obstruction==0)
    return free,heights

def clear(scene,owners,eye,xyz,allowed=()):
    xyz=np.atleast_2d(xyz)
    origin=np.repeat(np.array(eye)[None],len(xyz),axis=0)
    d=xyz-origin
    loc,ray,face=scene.ray.intersects_location(origin,d,multiple_hits=False)
    good=np.ones(len(xyz),bool)
    good[ray]=(np.linalg.norm(loc-origin[ray],axis=1)>=np.linalg.norm(d[ray],axis=1)-.012)|np.isin(owners[face],allowed)
    return good

def find_path(mask,start,end):
    prev={start:None}; queue=deque([start])
    while queue:
        here=queue.popleft()
        if here==end:break
        for di,dj in ((0,1),(0,-1),(1,0),(-1,0)):
            nxt=here[0]+di,here[1]+dj
            if nxt not in prev and mask[nxt]:
                prev[nxt]=here;queue.append(nxt)
    line=[end]
    while line[-1]!=start:line.append(prev[line[-1]])
    return line[::-1]

def choose(scene,ids,ms,free,heights):
    # Centroid of a real upward-facing sofa cushion triangle, near the middle of the seat.
    m=ms[82];centers=m.triangles_center
    ok=(abs(m.face_normals[:,1])>.85)&(centers[:,1]>.28)&(centers[:,1]<.60)
    candidates=np.flatnonzero(ok)
    tri=candidates[np.argmin(np.linalg.norm(centers[candidates]-[-3.9,.40,3.72],axis=1))]
    fire=centers[tri];rug=ms[86].triangles_center
    rug=rug[np.argmax(ms[86].area_faces*(rug[:,1]>0))]
    # Use multiple points on both seating banks and the pillows for the blind-pose check.
    probes=np.vstack([fire]+[ms[i].triangles_center[::max(1,len(ms[i].faces)//80)] for i in [78,79,80,81,82]])
    radius=ndimage.distance_transform_edt(free)*CELL-DIST_MARGIN
    mask=radius>=.325
    labels,n=ndimage.label(mask)
    ends=[]
    for rc in np.argwhere(mask)[::7]:
        xz=world(rc);dst=np.linalg.norm(xz-fire[[0,2]])
        if .75<dst<1.65:ends.append((float(radius[tuple(rc)])-.2*abs(dst-1.15),tuple(rc)))
    best=None
    for _,end in sorted(ends,reverse=True):
        if clear(scene,ids,point(world(end),.54),fire)[0]:best=end;break
    if best is None:raise ValueError('No reachable viewing position')
    end=best
    spawns=[]
    for rc in np.argwhere(labels==labels[end])[::29]:
        x,z=world(rc)
        if -1.3<z<-.02 and -5.9<x<2.8:zone='kitchen'
        elif 9.4<x<13.9 and -1.25<z<2.3:zone='bedroom'
        else:continue
        spawns.append(((zone=='bedroom',radius[tuple(rc)],x),tuple(rc),zone))
    chosen=None
    for _,rc,zone in sorted(spawns,reverse=True):
        eye=point(world(rc),float(heights[rc])+.50)
        if not clear(scene,ids,eye,probes,range(78,83)).any():
            chosen=rc,zone,eye;break
    if not chosen:
        raise ValueError(f'No blind pose of {len(spawns)} candidates in goal component')
    start,zone,eye=chosen
    bound=min(radius[start],radius[end])
    for threshold in np.arange(bound,.315,-.01):
        region=radius>=threshold;cc,_=ndimage.label(region)
        if cc[start] and cc[start]==cc[end]:break
    line=find_path(region,start,end)
    narrow=min(line,key=lambda rc:radius[rc]);width=2*radius[narrow]
    # Choose a fixed camera where the inspected surface and several nearby rug patches are visible.
    rugprobes=ms[86].triangles_center
    options=[]
    for x in np.linspace(-5.8,-.45,10):
        for z in np.linspace(-.15,3.55,9):
            rc=tuple(gridpos([x,z])[::-1])
            if not free[rc]:continue
            pos=np.array([x,1.98,z])
            if not clear(scene,ids,pos,fire)[0]:continue
            rcvis=clear(scene,ids,pos,rugprobes)
            sofa=clear(scene,ids,pos,probes)
            if rcvis.any():
                score=sofa.mean()+.7*rcvis.mean()-.09*abs(np.linalg.norm(pos-fire)-3.8)
                options.append((score,pos,rugprobes[rcvis][np.argmin(np.linalg.norm(rugprobes[rcvis]-[-4,0,2.7],axis=1))]))
    _,cam,rug=max(options,key=lambda row:row[0])
    look=fire*.62+rug*.38
    return dict(ignition=dict(mesh='m082',renderTriangle=int(tri),barycentric=[1/3]*3,point=fire.tolist()),
        fixedCamera=dict(position=cam.tolist(),target=look.tolist(),verticalFovDeg=61,aspect=16/9,visibleSurfaceWitnesses=[fire.tolist(),rug.tolist()]),
        spawn=dict(zone=zone,position=point(world(start),eye[1]-.5).tolist(),cameraPosition=eye.tolist(),headingDeg=90,occludedSofaProbes=len(probes)),
        path=dict(centrelineXZ=[world(rc).round(4).tolist() for rc in line],minClearDiameterM=round(width,4),
                  bottleneckXZ=world(narrow).round(4).tolist(),requiredWidthM=.65,passes=bool(width>=.65),gridCellM=CELL,
                  method='4-connected supported floor, obstacles from both exported meshes, height band 0.035..0.69 m above local floor, distance-transform diameter less two cell diagonals.'),
        rugWitness=rug.tolist())



def draw_views(scene,owners,objects,res):
    preview=OUT/'preview'
    preview.mkdir(exist_ok=True)
    colors=np.array([COL[o['flammabilityClass']] for o in objects],float)
    normal=scene.face_normals
    light=np.array([.38,.84,-.39])
    facecol=np.clip(colors[owners]*(.68+.30*abs(normal@light))[:,None],0,255).astype('uint8')
    def raster(origins,dirs,w,h):
        hits=np.concatenate([scene.ray.intersects_first(origins[i:i+40000],dirs[i:i+40000]) for i in range(0,len(dirs),40000)])
        pixels=np.full((len(dirs),3),[242,245,243],dtype='uint8')
        pixels[hits>=0]=facecol[hits[hits>=0]]
        return Image.fromarray(pixels.reshape(h,w,3))
    def font(size):return ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',size)
    def tag(d,p,txt,shift,color):
        x,y=p; tx,ty=x+shift[0],y+shift[1]
        d.line([(x,y),(tx,ty)],fill=color,width=2)
        d.ellipse([x-4,y-4,x+4,y+4],fill=color,outline='white')
        box=d.textbbox((tx,ty),txt,font=font(16),anchor='lm')
        d.rounded_rectangle((box[0]-6,box[1]-5,box[2]+6,box[3]+5),4,fill='#172c36')
        d.text((tx,ty),txt,anchor='lm',font=font(16),fill='white')
    def frame(im,title,footer):
        panel=Image.new('RGB',(im.width,im.height+104),'#f8f9f6')
        panel.paste(im,(0,54))
        d=ImageDraw.Draw(panel)
        d.text((20,10),title,font=font(23),fill='#1c343b')
        x=24
        for key,txt in [(FAB,'织物'),(WOOD,'木材 / 纸'),(INERT,'无供燃')]:
            d.rectangle([x,panel.height-29,x+14,panel.height-15],fill=tuple(COL[key]))
            d.text((x+22,panel.height-35),txt,font=font(15),fill='#26363b')
            x+=115
        d.text((x+25,panel.height-35),footer,font=font(15),fill='#384950')
        return panel
    w,h=1440,456
    scale=65; xmin=-7; zmax=4.95
    v,u=np.mgrid[0:h,0:w]
    x=xmin+u.ravel()/scale; z=zmax-v.ravel()/scale
    origins=np.column_stack([x,np.full_like(x,1.78),z])
    im=raster(origins,np.tile([0,-1,0],(len(x),1)),w,h);d=ImageDraw.Draw(im)
    def top(xz):return tuple(np.round([(xz[0]-xmin)*scale,(zmax-xz[1])*scale]).astype(int))
    path=res['path']
    d.line([top(p) for p in path['centrelineXZ']],fill='#00836c',width=3)
    fire=np.array(res['ignition']['point']);eye=np.array(res['fixedCamera']['position'])
    target=np.array(res['fixedCamera']['target']);spawn=np.array(res['spawn']['position'])
    d.line([top(eye[[0,2]]),top(target[[0,2]])],fill='#225a99',width=3)
    tag(d,top(fire[[0,2]]),'沙发 · 起火表面',(-42,-44),'#b33821')
    tag(d,top(eye[[0,2]]),'固定监控',(-24,58),'#245d98')
    tag(d,top(spawn[[0,2]]),'卧室 · Go2 出生点',(28,32),'#007953')
    gate=path['doorway']
    tag(d,top(gate['centreXZ']),f"门洞 ≥ {gate['clearWidthLowerBoundM']:.2f} m",(-65,-65),'#007953')
    tag(d,top([-4.85,2.23]),'客厅地毯',(-70,53),'#9e4a22')
    tag(d,top([-.50,1.23]),'餐桌',(45,16),'#8e6224')
    im=frame(im,'全屋表面标注  /  俯视剖切','绿线为核验通路。图中上方为 +Z，右方为 +X。')
    im.save(preview/'semantics_topdown.png')
    w,h=1152,648; v,u=np.mgrid[0:h,0:w]
    forward=(target-eye)/np.linalg.norm(target-eye)
    right=np.cross(forward,[0,1,0]);right/=np.linalg.norm(right)
    up=np.cross(right,forward);f=h/(2*np.tan(np.deg2rad(res['fixedCamera']['verticalFovDeg']/2)))
    dirs=forward+((u.ravel()+.5-w/2)/f)[:,None]*right+((h/2-v.ravel()-.5)/f)[:,None]*up
    im=raster(np.tile(eye,(len(dirs),1)),dirs,w,h)
    def project(p):
        delta=np.array(p)-eye
        return np.round([w/2+f*(delta@right)/(delta@forward),h/2-f*(delta@up)/(delta@forward)]).astype(int)
    d=ImageDraw.Draw(im)
    tag(d,project(fire),'沙发坐垫 · m082',(30,-52),'#be4022')
    tag(d,project(res['rugWitness']),'客厅地毯 · m086',(-55,-30),'#be4022')
    frame(im,'客厅表面标注  /  推荐固定监控视角','按实际网格射线投影，灰色包括材质尚待确认的饰件。').save(preview/'living_room_zone.png')


def audit():
    semantics=json.loads((OUT/'scene_semantics.json').read_text(encoding='utf8'))
    objects=semantics['objects'];rd,ms=geometry('render');dd,depth=geometry('depth')
    scene,owners=parts(ms)
    ra,heights=occupancy(ms,objects);da,_=occupancy(depth,objects);free=ra&da
    res=choose(scene,owners,ms,free,heights)
    path=res['path'];line=np.array(path['centrelineXZ'])
    # Bedroom partition is the actual Wood0035 wall panel. Measure horizontal
    # free runs through its full Z thickness at the selected path crossing.
    slab=np.array(objects[190]['worldAabb'])
    sections=[]
    for x,z in line[(line[:,1]>=slab[0,2])&(line[:,1]<=slab[1,2])&(line[:,0]>9)]:
        c,r=gridpos([x,z]); row=free[r];lo=hi=c
        while lo>0 and row[lo-1]:lo-=1
        while hi+1<len(row) and row[hi+1]:hi+=1
        sections.append(((hi-lo-1)*CELL,float(z),float(ORIGIN[0]+CELL*(hi+lo)/2)))
    width,z,x=min(sections)
    path['doorway']=dict(partition='m190',centreXZ=[x,z],axis='X',clearWidthLowerBoundM=round(width,4),sampledSections=len(sections))
    path['maxFloorStepM']=round(float(max(abs(np.diff([heights[tuple(gridpos(p)[::-1])] for p in line])))),5)
    assert path['passes'] and width>=.65
    def stats(doc,meshes,level):
        p=OUT/f'modern_apartment_{level}.glb'
        return dict(triangles=sum(len(m.faces) for m in meshes),bytes=p.stat().st_size,meshes=len(meshes),
            bounds=np.array([np.min([m.bounds[0] for m in meshes],axis=0),np.max([m.bounds[1] for m in meshes],axis=0)]).tolist(),
            floorMaxY=float(meshes[195].bounds[1,1]),sha256=hashlib.sha256(p.read_bytes()).hexdigest())
    export={k:stats(doc,m,k) for k,doc,m in [('render',rd,ms),('depth',dd,depth)]}
    assert all(v['floorMaxY']==0 for v in export.values())
    assert rd['nodes']==dd['nodes'] and len(objects)==len(ms)==len(depth)==244
    src,_=read(SOURCE);assert rd['materials']==src['materials']
    doc,data=read(OUT/'modern_apartment_render.glb')
    images=[]
    for img in doc['images']:
        bv=doc['bufferViews'][img['bufferView']];off=bv.get('byteOffset',0)
        with Image.open(BytesIO(data[off:off+bv['byteLength']])) as im:
            assert im.format=='WEBP' and max(im.size)<=1024
            images.append(im.size)
    export['render'].update(materials=len(rd['materials']),textureCount=len(images),maxTextureDimension=max(max(s) for s in images))
    res.update(asset='Modern Apartment by Visthétique',sourceURL=URL,assets=export,
               coordinates=dict(units='metres',up='+Y',livingFloorTopY=0,sourceFloorTopY=.22852915712449764,
                                originalHierarchyScaleBaked=True,floorLevelingMaxM=.00031),
               limits='Static geometry and sampled visibility. No real-time FPS or locomotion measurement.')
    dump('scene_manifest.json',res);draw_views(scene,owners,objects,res)
    review_html(res,objects,semantics)
    print(json.dumps({k:v for k,v in path.items() if k!='centrelineXZ'},ensure_ascii=False))
    print('spawn',res['spawn'])


def review_html(res,objects,semantics):
    p=res['path'];gate=p['doorway']
    rows=''.join('<tr>'+''.join(f'<td>{escape(str(v))}</td>' for v in (o['id'],o['node'],o['semanticRole'],o['material'],o['flammabilityClass'],o['surfaceAreaM2'],o['basis']))+'</tr>' for o in objects)
    report=f'''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Modern Apartment · 标注审阅</title>
<style>*{{box-sizing:border-box}}body{{margin:0;background:#f2f3ef;color:#1e3438;font:16px/1.6 Inter,"Microsoft YaHei",sans-serif}}main{{max-width:1250px;margin:auto;padding:32px 24px}}h1{{font-size:clamp(30px,4vw,52px);margin:0;letter-spacing:-.04em}}h2{{margin:24px 0 6px}}img{{display:block;width:100%;height:auto}}figure{{margin:18px 0;background:white;border:1px solid #c6d0cb}}a{{color:#126254}}.meta{{border-top:2px solid #213e39;padding:12px 0}}details{{margin:24px 0}}.scroll{{overflow:auto;max-height:600px}}table{{border-collapse:collapse;background:white;font-size:13px}}td,th{{padding:6px 10px;border:1px solid #d7dfd9;text-align:left}}th{{background:#e2ebe6;position:sticky;top:0}}</style>
<main><h1>Modern Apartment</h1><p class="meta">全屋表面与通行标注　 /　 米制 · Y-up · 客厅大理石顶面 0 m</p>
<p>沿图中绿线，从卧室到客厅的最窄净宽下界为 <b>{p['minClearDiameterM']:.2f} m</b>，穿过卧室隔断的门洞净宽下界为 <b>{gate['clearWidthLowerBoundM']:.2f} m</b>。Go2 宽度检查采用 0.65 m。</p>
<figure><img src="preview/semantics_topdown.png" alt="全屋俯视语义、卧室门洞与通行路线"></figure>
<figure><img src="preview/living_room_zone.png" alt="真实固定相机透视，标出坐垫与地毯"></figure>
<h2>优先核对</h2><p>Plane.002 按材质分为大理石和木地板、墙壳、顶板及收边。Plane.004 为卧室端木作与镀铬饰件，Plane.007 为厨房一侧的木质柜体组合。地毯位于 CouchSet 的 texturatapete_sala 材质槽。木芯沙发框架与白色休闲椅的材料为推断，请优先复核。</p>
<p>相邻对象包括地毯、窗帘、木质茶几与椅脚、休闲椅和音箱织物面。距离按网格表面采样，详见语义文件。材质分类供数字场景使用，未测材料默认关闭供燃。</p>
<details><summary>查看全部 {len(objects)} 项标注</summary><div class="scroll"><table><tr><th>ID</th><th>节点</th><th>角色</th><th>材质</th><th>类别</th><th>面积 m²</th><th>依据</th></tr>{rows}</table></div></details>
<p><a href="scene_manifest.json">几何体检</a>　 <a href="scene_semantics.json">语义与邻接</a>　 <a href="ATTRIBUTION.txt">Visthétique · CC BY 4.0</a></p></main></html>'''
    (OUT/'annotation_review.html').write_text(report,encoding='utf8')


if __name__=='__main__':audit()
