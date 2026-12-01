"""Local RGB-only YOLO segmentation pilot. Render metadata never enters the model."""
import os
os.environ['YOLO_CONFIG_DIR']='D:/interiorgs_data/fire-vision/config'
os.environ['WANDB_DISABLED']='true'
from pathlib import Path
import argparse,json,time
import cv2
import numpy as np
ROOT=Path('D:/interiorgs_data/fire-vision/pilot-v1')

def prepare(test_only=False):
    stats=json.loads((ROOT/'dataset/stats.json').read_text()) if test_only else {}
    metadata=[m for m in json.loads((ROOT/'dataset/metadata.json').read_text()) if m['split']!='test'] if test_only else []
    for split,expected in ([('test',160)] if test_only else [('train',900),('val',120),('test',160)]):
        files=sorted((ROOT/'raw').glob(f'{split}_*.json'))
        assert len(files)==expected,(split,len(files),expected)
        for part in ['images','labels','masks']:(ROOT/'dataset'/part/split).mkdir(parents=True,exist_ok=True)
        negative=instances=0
        for p in files:
            name=p.stem;m=json.loads(p.read_text());metadata.append(m)
            rgb=cv2.imread(str(p.with_suffix('.rgb.png')))
            signal=cv2.imread(str(p.with_suffix('.label.png')),0)
            assert rgb.shape==(360,640,3) and signal.shape==(360,640)
            binary=np.uint8(signal>15)*255
            n,ids,regions,_=cv2.connectedComponentsWithStats(binary)
            mask=np.zeros_like(binary)
            for k in range(1,n):
                if regions[k,cv2.CC_STAT_AREA]>=24:mask[ids==k]=255
            lines=[]
            for contour in cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]:
                contour=cv2.approxPolyDP(contour,.65,True).reshape(-1,2)
                if len(contour)<3:continue
                points=contour/np.array([640,360])
                lines.append('0 '+' '.join(f'{v:.6f}' for v in points.flatten()))
            negative+=not bool(lines);instances+=len(lines)
            cv2.imwrite(str(ROOT/'dataset/images'/split/f'{name}.jpg'),rgb,[cv2.IMWRITE_JPEG_QUALITY,95])
            cv2.imwrite(str(ROOT/'dataset/masks'/split/f'{name}.png'),mask)
            (ROOT/'dataset/labels'/split/f'{name}.txt').write_text('\n'.join(lines))
        stats[split]={'images':len(files),'negative':negative,'regions':instances,'routes':len(set(m['route'] for m in metadata if m['split']==split))}
    (ROOT/'dataset/data.yaml').write_text(f'path: {ROOT.as_posix()}/dataset\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n  0: flame\n')
    (ROOT/'dataset/metadata.json').write_text(json.dumps(metadata,indent=2))
    (ROOT/'dataset/stats.json').write_text(json.dumps(stats,indent=2))
    print(json.dumps(stats,indent=2),flush=True)

def train():
    from ultralytics import YOLO,settings
    settings.update({'sync':False,'wandb':False,'comet':False,'mlflow':False})
    os.chdir(ROOT)
    model=YOLO('yolo11n-seg.pt')
    model.train(data=str(ROOT/'dataset/data.yaml'),epochs=20,imgsz=512,batch=24,device=0,
        workers=2,project=str(ROOT/'runs'),name='rgb-flame',exist_ok=True,seed=20261003,
        patience=10,cache=False,plots=False,save_period=-1,amp=True,
        hsv_h=.015,hsv_s=.3,hsv_v=.3,fliplr=.5,degrees=5,translate=.1,scale=.3,
        mosaic=.5,close_mosaic=8,verbose=False)

def infer_union(result,threshold):
    mask=np.zeros((360,640),bool)
    if result.masks is not None:
        for pixels,confidence in zip(result.masks.data.cpu().numpy(),result.boxes.conf.cpu().numpy()):
            if confidence>=threshold:
                assert pixels.shape==mask.shape,'retina_masks=True is required'
                mask|=pixels>.5
    return mask

def score(rows):
    tp=sum(x['tp'] for x in rows);fp=sum(x['fp'] for x in rows);fn=sum(x['fn'] for x in rows)
    neg=[x for x in rows if x['gt_pixels']==0]
    pos=[x for x in rows if x['gt_pixels']>0]
    return {'images':len(rows),'pixel_iou':tp/max(1,tp+fp+fn),'pixel_precision':tp/max(1,tp+fp),
        'pixel_recall':tp/max(1,tp+fn),'positive_mean_iou':float(np.mean([x['iou'] for x in pos])) if pos else None,
        'negative_images':len(neg),'false_positive_images':sum(x['pred_pixels']>0 for x in neg)}

def evaluate():
    from ultralytics import YOLO
    import torch
    model=YOLO(str(ROOT/'runs/rgb-flame/weights/best.pt'))
    out=ROOT/'result';out.mkdir(exist_ok=True)
    # Select confidence on validation only, then freeze it for test.
    val_files=sorted((ROOT/'dataset/images/val').glob('*.jpg'))
    val_results=[model.predict(str(x),imgsz=640,device=0,retina_masks=True,conf=.05,verbose=False)[0].cpu() for x in val_files]
    candidates=[]
    for threshold in [.1,.2,.3,.4,.5,.6]:
        rows=[]
        for p,r in zip(val_files,val_results):rows.append(compare(p,infer_union(r,threshold),'val'))
        candidates.append({'confidence':threshold,**score(rows)})
    confidence=max(candidates,key=lambda x:x['pixel_iou'])['confidence']
    files=sorted((ROOT/'dataset/images/test').glob('*.jpg'));rows=[];timings=[];panels=[]
    for _ in range(10):model.predict(str(files[0]),imgsz=640,device=0,retina_masks=True,conf=confidence,verbose=False)
    for p in files:
        rgb=cv2.imread(str(p));torch.cuda.synchronize();start=time.perf_counter()
        r=model.predict(rgb,imgsz=640,device=0,retina_masks=True,conf=confidence,verbose=False)[0]
        torch.cuda.synchronize();timings.append((time.perf_counter()-start)*1000)
        mask=infer_union(r,confidence);row=compare(p,mask,'test');rows.append(row)
        gt=cv2.imread(str(ROOT/'dataset/masks/test'/f'{p.stem}.png'),0).squeeze()>0
        a=overlay(rgb,gt,(70,230,80));b=overlay(rgb,mask,(220,110,30))
        cv2.putText(a,'Reference',(12,25),cv2.FONT_HERSHEY_SIMPLEX,.65,(255,255,255),2)
        label=f'IoU {row["iou"]:.2f}' if row['gt_pixels'] else ('No false positive' if not row['pred_pixels'] else 'False positive')
        cv2.putText(b,f'YOLO RGB only | {label}',(12,25),cv2.FONT_HERSHEY_SIMPLEX,.65,(255,255,255),2)
        cv2.imwrite(str(out/f'{p.stem}.jpg'),np.hstack([a,b]),[cv2.IMWRITE_JPEG_QUALITY,90])
    summary={'model':'YOLO11n-seg','input':'RGB 640x360, inference imgsz=640','training_imgsz':512,
        'gpu':torch.cuda.get_device_name(0),'confidence':confidence,
        'test':score(rows),'routes':{route:score([r for r in rows if r['route']==route]) for route in sorted(set(r['route'] for r in rows))},
        'latency_ms':{'median':float(np.median(timings)),'p95':float(np.percentile(timings,95)),
        'scope':'Batch 1 Python predict including preprocessing and postprocessing; excludes camera capture, disk read and drawing. GPU warmed; browser may share GPU.'},
        'validation_thresholds':candidates,'samples':rows,'dataset':json.loads((ROOT/'dataset/stats.json').read_text()),
        'limits':'Same room, same fire simulation; disjoint camera routes. No real-camera or unseen-scene validation. Reference masks: emission luminance >15/255, components >=24px. YOLO polygons fill holes; pixel evaluation retains original holes.'}
    (out/'metrics.json').write_text(json.dumps(summary,indent=2))
    report(summary,out)
    print(json.dumps({k:v for k,v in summary.items() if k not in ['samples','validation_thresholds']},indent=2),flush=True)

def compare(p,mask,split):
    gt=cv2.imread(str(ROOT/'dataset/masks'/split/f'{p.stem}.png'),0).squeeze()>0
    tp=int((gt&mask).sum());fp=int((~gt&mask).sum());fn=int((gt&~mask).sum())
    meta=json.loads((ROOT/'raw'/f'{p.stem}.json').read_text())
    return {'id':p.stem,'route':meta['route'],'time':meta['time'],'tp':tp,'fp':fp,'fn':fn,
        'gt_pixels':int(gt.sum()),'pred_pixels':int(mask.sum()),'iou':tp/max(1,tp+fp+fn)}

def overlay(rgb,mask,color):
    result=rgb.copy();result[mask]=(.55*result[mask]+.45*np.array(color)).astype(np.uint8)
    contours=cv2.findContours(np.uint8(mask)*255,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0]
    cv2.drawContours(result,contours,-1,color,1);return result

def report(s,out):
    test=s['test'];cards=[]
    # All test images are available, sorted by route and fire time, without cherry-picking.
    for row in sorted(s['samples'],key=lambda r:(r['route'],r['time'])):
        label=f'IoU {row["iou"]:.3f}' if row['gt_pixels'] else ('无可见火焰，未误报' if not row['pred_pixels'] else '无可见火焰，有误报')
        cards.append(f'<figure data-route="{row["route"]}"><img loading="lazy" src="{row["id"]}.jpg"><figcaption>{row["id"]} · {row["time"]:.1f} 秒 · {label}</figcaption></figure>')
    html='''<!doctype html><meta charset="utf-8"><title>RGB 火焰识别 · 留出视角测试</title><style>body{background:#111824;color:#e5edf5;font:16px system-ui;max-width:1320px;margin:36px auto;padding:0 20px}h1{font-size:30px}.metrics{display:flex;gap:28px;flex-wrap:wrap;background:#203044;padding:24px;border-radius:12px}.metrics b{font-size:30px;display:block}p{line-height:1.8;color:#bbcbdc}img{width:100%}figure{margin:25px 0;background:#203044;border-radius:8px;overflow:hidden}figcaption{padding:12px}button{padding:10px;margin:5px;cursor:pointer}a{color:#91caff}</style>'''
    html+=f'<h1>只看 RGB，定位画面中的火焰</h1><p>YOLO11n-seg · 900 张训练 / 120 张验证 / 160 张测试 · 19 组相机轨迹<br>左：渲染贡献参考标签（绿）　右：模型预测（蓝）。模型没有读取深度、物体 ID、温度或燃烧状态。</p><div class="metrics"><span>像素 IoU<b>{test["pixel_iou"]:.1%}</b></span><span>像素精确率<b>{test["pixel_precision"]:.1%}</b></span><span>像素召回率<b>{test["pixel_recall"]:.1%}</b></span><span>推理中位数<b>{s["latency_ms"]["median"]:.1f} ms</b></span></div>'
    route_names={'test_0':'近处桌椅','test_1':'另一侧桌椅','test_2':'柜体严重遮挡','test_3':'柜体近侧'}
    html+='<table style="width:100%;text-align:left;margin-top:24px"><tr><th>留出视角</th><th>像素 IoU</th><th>像素精确率</th><th>像素召回率</th><th>无火误报</th></tr>'
    for name,row in s['routes'].items():
        html+=f'<tr><td>{route_names[name]}</td><td>{row["pixel_iou"]:.1%}</td><td>{row["pixel_precision"]:.1%}</td><td>{row["pixel_recall"]:.1%}</td><td>{row["false_positive_images"]}/{row["negative_images"]}</td></tr>'
    html+='</table>'
    html+=f'<p>无火测试图误报：{test["false_positive_images"]} / {test["negative_images"]}；置信度 {s["confidence"]} 由验证集选定。推理延迟含 Python 预处理与后处理，不含取图与显示；并非机器人整链路帧率。</p><p>边界：测试是同一房间、同一火灾时序中的留出视角；尚未验证真实相机、新房间或新火灾。标签仅指可见火焰，不代表整个燃烧物体的边界，也不标注纯烟雾。参考阈值 15/255，去除小于 24 像素的连通域。</p><p><a href="metrics.json">完整指标与逐图结果</a></p><div><button onclick="filter(\'all\')">全部视角</button><button onclick="filter(\'test_0\')">近处桌椅</button><button onclick="filter(\'test_1\')">另一侧桌椅</button><button onclick="filter(\'test_2\')">柜体遮挡</button><button onclick="filter(\'test_3\')">柜体近侧</button></div>'
    html+='<p>四个视角各取有火样本中 IoU 排名居中的一张：</p><img src="overview.jpg"><details><summary style="cursor:pointer;padding:20px">展开全部 160 张测试图（包括无火画面与失败样例）</summary>'+''.join(cards)+"</details><script>function filter(r){document.querySelector('details').open=true;document.querySelectorAll('figure').forEach(e=>e.style.display=(r==='all'||e.dataset.route===r)?'block':'none')}</script>"
    (out/'index.html').write_text(html,encoding='utf8')
    selected=[]
    for route in sorted(s['routes']):
        candidates=[r for r in s['samples'] if r['route']==route and r['gt_pixels']>0]
        selected.append(sorted(candidates,key=lambda r:r['iou'])[len(candidates)//2])
    panels=[cv2.imread(str(out/f'{r["id"]}.jpg')) for r in selected]
    cv2.imwrite(str(out/'overview.jpg'),np.vstack(panels))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','prepare-test','train','evaluate']);a=p.parse_args()
    {'prepare':prepare,'prepare-test':lambda:prepare(True),'train':train,'evaluate':evaluate}[a.action]()
