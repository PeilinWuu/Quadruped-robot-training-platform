"""GS-supported, finite-fuel room fire for visual production, not fire prediction.

Material assumptions, triangle-occluded reduced heat transfer and a surface
front drive every emitter. Only three explicit initial ignition patches exist.
"""
import argparse,json
from pathlib import Path
import numpy as np
from chair_material_study import write,sha
ROOT=Path('D:/interiorgs_data/houdini-gs/room-fire-v1')
OUT=ROOT/'scene'
SCENE=Path('D:/interiorgs_data/office_01')
MESH=Path('tmp/gs-mesh-validation/office_01/room_mesh.ply')
DURATION=24.;FPS=24;SPEED=12.
# These are effective production parameters; they are not measured properties.
# dose includes sensible heating and moisture drying; model seconds run 12x.
MATERIALS={
 'seat_cover_foam':dict(label='织物与泡沫座垫',density=45,cp=1500,moisture=.03,fuelKgM2=2.2,heatMJkg=24,doseKJm2=120,fluxKWm2=220,spreadMps=.19,soot=.05,char=.85),
 'wood_back':dict(label='薄木板靠背',density=540,cp=1600,moisture=.08,fuelKgM2=4.,heatMJkg=18,doseKJm2=210,fluxKWm2=155,spreadMps=.12,soot=.025,char=.94),
 'wood_frame':dict(label='木质框架',density=580,cp=1600,moisture=.08,fuelKgM2=7.,heatMJkg=18,doseKJm2=300,fluxKWm2=150,spreadMps=.085,soot=.025,char=.94),
 'table_wood':dict(label='木桌可燃表层',density=580,cp=1600,moisture=.08,fuelKgM2=5.,heatMJkg=18,doseKJm2=220,fluxKWm2=190,spreadMps=.16,soot=.025,char=.94),
 'cabinet_wood':dict(label='木柜与木饰面',density=520,cp=1600,moisture=.07,fuelKgM2=6.,heatMJkg=18,doseKJm2=240,fluxKWm2=180,spreadMps=.15,soot=.035,char=.94),
 'paper':dict(label='纸巾与纸制包装',density=250,cp=1400,moisture=.05,fuelKgM2=.25,heatMJkg=16,doseKJm2=45,fluxKWm2=100,spreadMps=.32,soot=.02,char=.9),
 'wet_organic':dict(label='高含水水果与鲜花',density=900,cp=3500,moisture=.85,fuelKgM2=1.5,heatMJkg=12,doseKJm2=4200,fluxKWm2=35,spreadMps=.015,soot=.012,char=.45),
 'inert':dict(label='瓷砖、石材、陶瓷、玻璃及金属',density=2200,cp=850,moisture=0,fuelKgM2=0,heatMJkg=0,doseKJm2=1e12,fluxKWm2=0,spreadMps=0,soot=0,char=0),
}

def classify(o):
    name=o['object_name'];i=int(o['instance_id'])
    if name in ['fruit','flowers','plant','cake','Dairy','Delicatessen']:return 'wet_organic'
    if name in ['chair','high chair','Multi person sofa']:return 'wood_frame'
    if name in ['table','Bar counter']:return 'table_wood'
    if name in ['wardrobe','shelf','floor mold']:return 'cabinet_wood'
    if name=='box' and i in [495,505,506,507]:return 'paper'
    return 'inert'

def geometry():
    import trimesh
    from scipy.spatial import cKDTree
    from scene_surfaces import gaussians
    OUT.mkdir(parents=True,exist_ok=True)
    catalog=json.loads((SCENE/'semantic_bridge_all/objects_material_catalog.json').read_text(encoding='utf8'))
    catalog={int(o['instance_id']):o for o in catalog}
    assignments=[dict(id=i,object=o['object_name'],material=classify(o),assumption=True) for i,o in catalog.items()]
    write(OUT/'materials.json',dict(schema='assumed-room-materials-v1',materials=MATERIALS,objects=assignments,
        activeParameters=['fuelKgM2','heatMJkg','doseKJm2','fluxKWm2','spreadMps','soot','char'],
        descriptiveParameters=['density','cp','moisture'],
        parameterNote='Density, heat capacity and moisture document the hypothesis; they are not independently integrated. Ignition dose is the effective fitted heating/drying threshold.',
        floor=dict(material='inert',evidence='Visible ceramic tile floor; no invented combustible floor coating.'),
        scope='Effective surface fuel and ignition-dose hypotheses for art direction. No measured species, hidden structure, oxygen or structural failure. Semantic object class overrides unreliable prior material labels.'))
    mesh=trimesh.load(MESH,process=False);p=gaussians(SCENE/'3dgs_explicit.ply')
    ids=np.load(SCENE/'semantic_bridge_all/gaussian_instance_ids.npy');center=mesh.triangles_center
    crop=(center[:,0]>-2.6)&(center[:,0]<6.55)&(center[:,2]>.15)&(center[:,2]<6.45)&(center[:,1]>.10)&(center[:,1]<2.1)
    fi=np.flatnonzero(crop&(mesh.area_faces>1e-8));dist,near=cKDTree(p).query(center[fi],k=3)
    votes=ids[near];owner=votes[:,0];agree=(votes==owner[:,None]).sum(1)>=2
    material=np.array([classify(catalog[int(i)]) if int(i) in catalog else 'inert' for i in owner],dtype='<U24')
    keep=agree&(dist[:,0]<.085)&(material!='inert');fi=fi[keep];owner=owner[keep];material=material[keep]
    pos=center[fi];normal=mesh.face_normals[fi].copy()
    for o in np.unique(owner):
        ix=owner==o;c=np.array(catalog[int(o)]['bbox_center']);c=c[[0,2,1]]*[1,1,-1]
        normal[ix]*=np.where(((pos[ix]-c)*normal[ix]).sum(1)<0,-1,1)[:,None]
    # Table labels describe real table geometry even when old material captions
    # accidentally refer to a chair. Chair seat material follows supported faces.
    for o in np.unique(owner):
        ix=owner==o
        if catalog[int(o)]['object_name'] in ['chair','high chair','Multi person sofa']:
            material[ix&(pos[:,1]>.52)]='wood_back'
            material[ix&(pos[:,1]>.30)&(pos[:,1]<.53)&(normal[:,1]>.35)]='seat_cover_foam'
    axis=np.argmax(abs(normal),1);nc=axis*2+(normal[np.arange(len(axis)),axis]<0)
    keys=np.column_stack((owner,np.floor(pos/.065).astype(int),nc))
    _,rep,inv=np.unique(keys,axis=0,return_index=True,return_inverse=True)
    area=np.bincount(inv,weights=mesh.area_faces[fi]);facepatch=np.full(len(mesh.faces),-1,int);facepatch[fi]=inv
    edges=facepatch[mesh.face_adjacency];edges=edges[(edges>=0).all(1)&(edges[:,0]!=edges[:,1])]
    patchowner=owner[rep];edges=edges[patchowner[edges[:,0]]==patchowner[edges[:,1]]];edges=np.unique(np.sort(edges,1),axis=0)
    np.savez_compressed(OUT/'surfaces.npz',position=pos[rep],normal=normal[rep],owner=patchowner,area=area,part=material[rep],edges=edges)
    # Same complete room mesh is the gas collider; no earlier chair-only crop.
    mesh.export(OUT/'collision.ply')
    report=[]
    for o in np.unique(patchowner):
        ix=patchowner==o
        report.append(dict(id=int(o),label=catalog[int(o)]['object_name'],patches=int(ix.sum()),areaM2=float(area[ix].sum())))
    write(OUT/'geometry.json',dict(objects=report,patches=len(area),acceptedFaces=len(fi),bounds=[pos.min(0).tolist(),pos.max(0).tolist()],meshHash=sha(MESH)))
    print('GEOMETRY',len(area),'patches',len(report),'objects',flush=True)

def prepare():
    from scipy.spatial import cKDTree
    from scipy.sparse import coo_matrix,save_npz
    from scene_visibility import Visibility
    from scene_heat import budget_columns
    import trimesh
    s=dict(np.load(OUT/'surfaces.npz'));p,n,area,owner,part=[s[k] for k in ['position','normal','area','owner','part']];N=len(p)
    dry=~np.isin(part,['wet_organic','inert']);sendnodes=np.flatnonzero(dry)
    # Aggregate ALL burning patch power into 20 cm source groups. The former
    # nearest-eight truncation discarded most of each object's radiating area.
    keys=np.column_stack((owner[sendnodes],np.floor(p[sendnodes]/.20).astype(int)))
    _,rep,groups=np.unique(keys,axis=0,return_index=True,return_inverse=True)
    representatives=sendnodes[rep];G=len(rep)
    aggregation=coo_matrix((np.ones(len(sendnodes)),(groups,sendnodes)),shape=(G,N)).tocsr()
    receivers=cKDTree(p).query_ball_point(p[representatives],1.6)
    send=np.repeat(np.arange(G),[len(v) for v in receivers]);rec=np.concatenate(receivers)
    different=owner[rec]!=owner[representatives[send]];send=send[different];rec=rec[different]
    mesh=trimesh.load(MESH,process=False);vis=Visibility(mesh.triangles)
    anchor=p[representatives]+n[representatives]*.025
    origin=anchor[send]+[0,.30,0];target=p[rec]+n[rec]*.025
    reachable=vis.visible(anchor,anchor+[0,.30,0])
    visible=vis.visible(origin,target)&reachable[send]
    delta=origin-target;r2=(delta*delta).sum(1);cos=np.maximum(0,(n[rec]*delta).sum(1)/np.sqrt(r2))
    weights=.32*area[rec]*cos/(4*np.pi*np.maximum(r2,.04**2))
    heat=budget_columns(coo_matrix((weights[visible],(rec[visible],send[visible])),shape=(N,G)).tocsr(),.32)
    save_npz(OUT/'heat.npz',heat);save_npz(OUT/'heat-aggregation.npz',aggregation)
    print('HEAT',G,'groups',len(rec),'rays',int(visible.sum()),'visible',flush=True)
    edges=s['edges'];length=np.linalg.norm(p[edges[:,0]]-p[edges[:,1]],axis=1)
    speeds=np.array([MATERIALS[v]['spreadMps'] for v in part]);cost=length/np.maximum(np.minimum(speeds[edges[:,0]],speeds[edges[:,1]]),1e-8)
    # Surface front uses actual mesh adjacency, not arbitrary across-gap edges.
    adjacency=[[] for _ in range(N)]
    for (i,j),c in zip(edges,cost):adjacency[i].append((j,float(c)));adjacency[j].append((i,float(c)))
    import heapq
    arrival=np.full(N,np.inf);reason=np.full(N,-1,int);queue=[];seeds=[]
    for o,t,point in [(116,0.,[2.5,.45,3.8]),(125,2.,[5.05,.45,4.68]),(54,4.,[-2.05,.85,2.6])]:
        ix=np.flatnonzero((owner==o)&dry);j=ix[np.argmin(np.linalg.norm(p[ix]-point,axis=1))]
        # Local initial patch only; all other ignitions need front or heat dose.
        seed=ix[np.linalg.norm(p[ix]-p[j],axis=1)<.14]
        for k in seed:heapq.heappush(queue,(t,int(k),int(o)))
        seeds.append(dict(id=o,timeSeconds=t,position=p[j].tolist(),radiusM=.14,patches=len(seed)))
    threshold=np.array([MATERIALS[v]['doseKJm2']*1000 for v in part]);initial=np.array([MATERIALS[v]['fuelKgM2'] for v in part]);fuel=initial.copy()
    hoc=np.array([MATERIALS[v]['heatMJkg']*1e6 for v in part]);peak=np.array([MATERIALS[v]['fluxKWm2']*1000 for v in part]);soot=np.array([MATERIALS[v]['soot'] for v in part]);charmax=np.array([MATERIALS[v]['char'] for v in part])
    dose=np.zeros(N);states=[];chars=[];rows=[];events=[];seen=set();dt=1/FPS
    for f in range(round(DURATION*FPS)+1):
        t=f/FPS
        while queue and queue[0][0]<=t:
            when,j,parent=heapq.heappop(queue)
            if np.isfinite(arrival[j]):continue
            arrival[j]=when;reason[j]=parent
            for k,c in adjacency[j]:
                if not np.isfinite(arrival[k]):heapq.heappush(queue,(when+c,k,int(owner[j])))
        age=np.maximum(t-arrival,0);burn=np.isfinite(arrival)&(fuel>1e-5)&(t>arrival)
        flux=peak*np.clip(age/1.1,0,1)*np.minimum(fuel/np.maximum(initial*.22,1e-9),1)*burn
        group_power=aggregation@(flux*area)
        incoming=heat@group_power/np.maximum(area,1e-9)
        dose+=incoming*dt*SPEED
        hit=np.flatnonzero((dose>=threshold)&~np.isfinite(arrival)&(fuel>0))
        for j in hit:
            h=heat.getrow(j);parent=int(owner[representatives[h.indices[np.argmax(h.data*group_power[h.indices])]]]) if h.nnz else -2
            heapq.heappush(queue,(t+dt,int(j),parent))
        state=np.zeros((N,11),np.float32);state[:,0]=293.15+np.minimum(dose/np.maximum(threshold,1)*300,300)+600*np.clip(age/1.1,0,1)*burn
        state[:,1]=np.maximum(fuel,1e-9);state[:,5]=flux;state[:,6]=burn;state[:,8]=incoming;state[:,10]=flux/np.maximum(hoc,1)*soot
        states.append(state);chars.append((charmax*np.clip(age/5,0,1)*(1-np.exp(-age/2))).astype('f4'))
        objects=[]
        for o in np.unique(owner):
            ix=owner==o;power=float(flux[ix]@area[ix]);active=bool(burn[ix].any())
            if active and int(o) not in seen:
                seen.add(int(o));js=np.flatnonzero(ix&burn);j=js[np.argmin(arrival[js])]
                events.append(dict(id=int(o),timeSeconds=float(arrival[j]),parent=int(reason[j]),kind='initial' if any(q['id']==o for q in seeds) else 'received-heat',position=p[j].tolist()))
            objects.append(dict(id=int(o),label=f'物体 {o}',hrrW=power,maxTemperatureK=float(state[ix,0].max()),burningAreaM2=float(area[ix&burn].sum())))
        rows.append(dict(time=t*SPEED,hrrW=float(flux@area),objects=objects))
        fuel=np.maximum(0,fuel-flux/np.maximum(hoc,1)*dt*SPEED)
    states=np.array(states);chars=np.array(chars)
    assert np.isfinite(states).all() and np.diff(states[:,:,1],axis=0).max()<1e-6
    pilot=np.zeros(N,bool)
    for q in seeds:pilot|=(owner==q['id'])&(np.linalg.norm(p-q['position'],axis=1)<q['radiusM'])
    np.savez_compressed(OUT/'material-states.npz',states=states,char=chars,position=p,normal=n,area=area,owner=owner,part=part,pilot=pilot,firstIgnition=np.where(np.isfinite(arrival),arrival*SPEED,-1),time=np.arange(len(states))/FPS*SPEED)
    recipe=dict(schema='room-fire-scene-v1',initialIgnitions=seeds,events=events,materialClockSpeed=SPEED,objects=[dict(id=int(o)) for o in np.unique(owner)],
        heat=dict(candidateRays=len(rec),visibleRays=int(visible.sum()),maxReturnedFraction=float(np.asarray(heat.sum(0)).max()),radiusM=1.6),
        scope='Uncalibrated finite surface fuel, triangle-occluded reduced radiation and mesh-adjacent artistic flame front. Not gas-to-solid feedback, oxygen-limited burning or flashover prediction.')
    write(OUT/'solid-report.json',dict(rows=rows,spec=recipe));write(OUT/'ignition-events.json',recipe)
    import chair_table_assets as assets
    assets.ROOT=ROOT;assets.OUT=OUT;assets.prepare([(int(o),dict(position=p[owner==o],normal=n[owner==o])) for o in np.unique(owner)])
    print('SPREAD',len(events),'objects peak',max(r['hrrW'] for r in rows)/1000,'kW proxy',flush=True)
    print(json.dumps(events),flush=True)

def sources():
    import hou
    from chair_surface_patches import coherent_noise
    a=np.load(OUT/'material-states.npz');p=a['position'];n=a['normal'];area=a['area'];owner=a['owner'];dx=.04
    lo=np.floor((p.min(0)-.09)/dx)*dx;dims=np.ceil((p.max(0)+.09-lo)/dx).astype(int);hi=lo+dims*dx
    rows=[];cols=[];weights=[]
    for off in [-.026,.026]:
        q=(p+n*off-lo)/dx-.5;b=np.floor(q).astype(int);frac=q-b
        for bits in np.ndindex(2,2,2):
            d=np.array(bits);ix=b+d;rows.extend((ix[:,2]*dims[1]+ix[:,1])*dims[0]+ix[:,0]);cols.extend(np.arange(len(p)));weights.extend(np.prod(np.where(d,frac,1-frac),axis=1)*.5*area/dx**2)
    rows=np.array(rows);cols=np.array(cols);weights=np.array(weights);size=int(np.prod(dims))
    raster=lambda v:np.bincount(rows,weights=weights*v[cols],minlength=size).astype('f4')
    folder=OUT/'sources-patches';folder.mkdir(exist_ok=True);report=json.loads((OUT/'solid-report.json').read_text());records=[]
    for f,state in enumerate(a['states']):
        noise=.8*coherent_noise(p-p.min(0),f/FPS,.15,.65,71231)+.2*coherent_noise(p-p.min(0),f/FPS,.065,.32,9173)
        w=np.clip((noise-.30)/.38,0,1);w=.002+(w*w*(3-2*w))**4*4;hrr=state[:,5];mod=hrr*w
        for o in np.unique(owner):
            ix=owner==o;total=float(mod[ix]@area[ix])
            if total>0:mod[ix]*=float(hrr[ix]@area[ix])/total
        ratio=np.divide(mod,hrr,out=np.ones_like(mod),where=hrr>0);energy=raster(mod/200000);fuel=np.minimum(energy,.85);fresh=np.clip(fuel/.012,0,1);mask=.8*fresh*fresh*(3-2*fresh)
        grids=[fuel,mask,np.minimum(energy*1.2,.8),raster(state[:,10]*ratio/.004)]
        g=hou.Geometry();g.addAttrib(hou.attribType.Prim,'name','')
        for name,grid in zip(['fuel','fuel_mask','temperature','density'],grids):
            v=g.createVolume(*map(int,dims),hou.BoundingBox(*(lo.tolist()+hi.tolist())));v.setAttribValue('name',name);v.setAllVoxelsFromString(grid.astype('f4').tobytes())
        g.saveToFile(str(folder/f'source.{f+1:04d}.bgeo.sc'));release=hrr*area;burn=state[:,6]>0
        records.append(dict(frame=f+1,modelTime=float(a['time'][f]),solidIndex=f,burning=int(burn.sum()),outsideSeed=int((burn&~a['pilot']).sum()),lower=int((burn&(p[:,1]<.32)).sum()),sourceSum=float(fuel.sum()),hrrW=float(release.sum()),centroid=(np.average(p,axis=0,weights=release) if release.sum()>0 else p.mean(0)).tolist(),objects=report['rows'][f]['objects'],damage=0))
        if f%48==0:print('ROOM SOURCES',f+1,flush=True)
    m=dict(schema='gs-native-to-pyro-v1',instance=116,source=str(folder),frames=len(records),fps=FPS,speed=SPEED,sourceNodes=len(p),lower=p.min(0).tolist(),upper=p.max(0).tolist(),gasLower=[-2.75,-.03,-.05],gasUpper=[6.8,3.15,6.75],rows=records,materialStudy=True,visualFront=True,roomFire=report['spec'],instances=np.unique(owner).tolist(),dynamic=False,collisionPath=str(OUT/'collision.ply'),collisionShellM=.005,sourceCalibration=dict(fuelCap=.85),note='Whole-room visual source model; local source cap is applied after per-object surface budget. Not conservation of gas energy.')
    write(OUT/'source_manifest-patches.json',m);print('ROOM SOURCES COMPLETE',dims.tolist(),flush=True)

def details():
    import html
    recipe=json.loads((OUT/'ignition-events.json').read_text());g=json.loads((OUT/'geometry.json').read_text());m=json.loads((OUT/'materials.json').read_text())
    labels={int(o['instance_id']):o['object_name'] for o in json.loads((SCENE/'semantic_bridge_all/objects_material_catalog.json').read_text(encoding='utf8'))}
    names={'chair':'座椅','table':'餐桌','wardrobe':'木柜','shelf':'托架/搁板','box':'纸巾盒','high chair':'吧椅','flowers':'鲜花','fruit':'水果'}
    rows=''.join(f'<tr><td>{v["label"]}</td><td>{v["moisture"]*100:g}%</td><td>{v["fuelKgM2"]:g}</td><td>{v["doseKJm2"]:g}</td><td>{v["fluxKWm2"]:g}</td><td>{v["spreadMps"]:g}</td></tr>' for k,v in MATERIALS.items() if k!='inert')
    events=''.join(f'<tr><td>{e["timeSeconds"]:.2f}</td><td>{html.escape(names.get(labels[e["id"]],labels[e["id"]]))} #{e["id"]}</td><td>{"初始局部点火" if e["kind"]=="initial" else "累计受热；最大贡献来自 #"+str(e["parent"])}</td></tr>' for e in sorted(recipe['events'],key=lambda e:e['timeSeconds']))
    page=f'''<!doctype html><meta charset="utf-8"><title>室内火灾：材料与引燃记录</title><style>body{{font:16px/1.7 system-ui;max-width:1100px;margin:40px auto;padding:0 24px;background:#10151b;color:#e5eaf0}}table{{border-collapse:collapse;width:100%;margin:20px 0}}td,th{{border:1px solid #465364;padding:8px;text-align:left}}a{{color:#8ecaff}}</style>
<h1>室内火灾：材料假设与引燃记录</h1><p><a href="/index.html?source=gs-generalization&case=room-fire">返回三维火场</a></p>
<p>为目录中的 {len(m['objects'])} 个对象分配材料类别，本次火区包含 {len(g['objects'])} 个有重建表面支持的对象、{g['patches']} 个表面单元。点火、传播只发生在这些支持表面上。地板按可见瓷砖处理，不主动供燃；餐具、玻璃、金属及墙柱不作为火源。</p>
<p>所有数值为视觉制作假设。材料模型每 12 秒对应回放 1 秒，24 秒片段压缩展示发展过程。蔓延速度一栏用回放秒；阈值剂量和表面源强不代表已标定的火灾实验。含水率、密度和比热目前用于说明材料假设，没有分别积分；真正驱动这一版的是有效燃料量、热值、引燃剂量、源强、前沿速度、产烟率和碳化上限。</p>
<table><tr><th>材料</th><th>含水率假设</th><th>有效燃料 kg/m²</th><th>引燃剂量 kJ/m²</th><th>峰值源强 kW/m²</th><th>表面前沿 m/回放秒</th></tr>{rows}</table>
<p>初始点火为中央座椅 #116（0 秒）、右侧座椅 #125（2 秒）、左墙木柜 #54（4 秒），每处半径 14 cm。后续先累计有三角形遮挡检查的邻近辐射剂量，再沿物体自身网格连接蔓延；每个源组向所有接收点的传热比例有上限。记录的父对象是引燃时最大的瞬时热贡献者，并不意味着累计热量仅来自它。</p>
<p>水果和鲜花采用高剂量、低源强设定，多数保持未燃；这只是把失水影响折算入引燃阈值，没有单独求解水分迁移、蒸汽或化学反应。尚未实现气相回热、氧气消耗、通风控制、轰燃判定或结构倒塌。</p>
<h2>本片段的 {len(recipe['events'])} 个引燃对象</h2><table><tr><th>回放秒</th><th>对象</th><th>触发来源</th></tr>{events}</table>
<p>完整输入：<a href="materials.json">材料 JSON</a> · <a href="ignition-events.json">传播记录 JSON</a>。制作参考：<a href="https://www.nist.gov/el/fcd/room-flashover-experiments-demonstrate-effectiveness-barrier-fabrics">NIST 家具室内燃烧实验</a>（仅支持材料构造影响燃烧这一原则，未以其数值标定）；<a href="https://www.sidefx.com/docs/houdini/nodes/sop/pyrosolver.html">SideFX Pyro Solver</a>。</p>'''
    (OUT/'materials.html').write_text(page,encoding='utf8')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['geometry','prepare','sources','details']);args=p.parse_args();globals()[args.stage]()
