"""Five existing held-out-view RGBs at the same fire time; no new rendering.
This validates the worker/geometry pipeline, not real-world 3D localization accuracy.
"""
import base64,json,subprocess,sys
from pathlib import Path
import cv2

root=Path(__file__).resolve().parents[2]
data=Path('D:/interiorgs_data/fire-vision/pilot-v1')
out=Path('D:/interiorgs_data/fire-vision/spatial-pilot-v1');out.mkdir(exist_ok=True)
files=[]
development='--add-development-views' in sys.argv
for file in sorted((data/'raw').glob('*.json')):
    if file.name.startswith('probe_'):continue
    meta=json.loads(file.read_text())
    selected=meta.get('route') in ('train_0','train_1','train_2','train_6','train_7') if development else meta.get('split') in ('test','val')
    if selected and abs(meta.get('time',0)-24)<1e-6 and not meta.get('noFire'):
        files.append((file,meta))
assert len(files)>=3
worker=subprocess.Popen([sys.executable,'-u',str(root/'src-tauri/resources/fire-runtime/infer_worker.py'),str(data/'runs/rgb-flame/weights/best.pt')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=sys.stderr,text=True)
rows=json.loads((out/'observations.json').read_text()) if development else []
try:
    for file,meta in files:
        rgb=cv2.imread(str(file.with_suffix('.rgb.png')))
        assert rgb is not None
        ok,encoded=cv2.imencode('.jpg',rgb,[cv2.IMWRITE_JPEG_QUALITY,92]);assert ok
        worker.stdin.write(json.dumps({'rgb':'data:image/jpeg;base64,'+base64.b64encode(encoded).decode()})+'\n');worker.stdin.flush()
        result=json.loads(worker.stdout.readline());assert 'error' not in result,result
        assert 'regions' in result
        rows.append(dict(id=meta['id'],camera=dict(world=meta['pose']['world'],projection=meta['pose']['projection'],width=640,height=360,
            content=dict(x=0,y=0,width=640,height=360)),regions=result['regions'],time=meta['time'],capturedAt=len(rows)))
        print(meta['id'],len(result['regions']),'regions',flush=True)
finally:
    worker.stdin.close();worker.wait(timeout=30)
output=out/('observations-development.json' if development else 'observations.json')
output.write_text(json.dumps(rows),encoding='utf-8')
print(output,flush=True)
