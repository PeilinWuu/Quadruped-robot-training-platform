"""Loopback-only dataset receiver and preview; no arbitrary output paths."""
import base64,json,re,sys,argparse,threading,time,os
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import unquote,urlsplit
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'houdini-fire-test'))
from importlib.util import spec_from_file_location,module_from_spec
spec=spec_from_file_location('preview',Path(__file__).resolve().parents[1]/'houdini-fire-test/serve-gs-native-preview.py');preview=module_from_spec(spec);spec.loader.exec_module(preview)
ROOT=Path('D:/interiorgs_data/fire-vision/pilot-v1').resolve();(ROOT/'raw').mkdir(parents=True,exist_ok=True)
MODEL=None
MODEL_LOCK=threading.Lock()

def infer_rgb(data):
    global MODEL
    import cv2,numpy as np
    os.environ['YOLO_CONFIG_DIR']='D:/interiorgs_data/fire-vision/config'
    import torch
    from ultralytics import YOLO
    encoded=data['rgb'].split(',',1)[1]
    rgb=cv2.imdecode(np.frombuffer(base64.b64decode(encoded,validate=True),np.uint8),cv2.IMREAD_COLOR)
    if rgb is None or rgb.shape!=(360,640,3):raise ValueError('Expected 640x360 RGB image')
    with MODEL_LOCK:
        if MODEL is None:
            MODEL=YOLO(str(ROOT/'runs/rgb-flame/weights/best.pt'))
            for _ in range(3):MODEL.predict(rgb,imgsz=640,device=0,retina_masks=True,verbose=False)
        threshold=json.loads((ROOT/'result/metrics.json').read_text())['confidence']
        torch.cuda.synchronize();start=time.perf_counter()
        result=MODEL.predict(rgb,imgsz=640,device=0,retina_masks=True,conf=threshold,verbose=False)[0]
        torch.cuda.synchronize();elapsed=(time.perf_counter()-start)*1000
        regions=[];mask=np.zeros(rgb.shape[:2],np.uint8)
        region_count=len(result.boxes)
        if result.masks is not None:
            mask=result.masks.data.any(dim=0).to(torch.uint8).cpu().numpy()
            if data.get('includeRegions',True):
                for xy,score in zip(result.masks.xy,result.boxes.conf.cpu().numpy()):
                    regions.append({'confidence':float(score),'polygon':xy.tolist()})
        visible=mask>0;rgb[visible]=(.55*rgb[visible]+.45*np.array([220,110,30])).astype(np.uint8)
        cv2.drawContours(rgb,cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0],-1,(220,110,30),1)
        ok,image=cv2.imencode('.jpg',rgb,[cv2.IMWRITE_JPEG_QUALITY,92]);assert ok
        return {'image':'data:image/jpeg;base64,'+base64.b64encode(image).decode(),'regions':regions,'regionCount':region_count,'inferenceMs':elapsed,'confidence':threshold}

class Handler(preview.Handler):
    def log_message(self,*args):pass
    def translate_path(self,path):
        url=unquote(urlsplit(path).path)
        if url.startswith('/vision/'):
            p=(ROOT/url[len('/vision/'):]).resolve()
            return str(p) if p.is_relative_to(ROOT) and p.suffix in ['.html','.png','.jpg','.json','.mp4'] else str(ROOT/'missing')
        return super().translate_path(path)
    def do_POST(self):
        if self.path not in ['/capture','/infer','/stream-report']:self.send_error(404);return
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<4000000:raise ValueError('Invalid payload size')
            data=json.loads(self.rfile.read(length))
            if self.path=='/stream-report':
                if not isinstance(data.get('samples'),list) or len(data['samples'])>600:raise ValueError('Invalid stream statistics')
                (ROOT/'result').mkdir(exist_ok=True)
                (ROOT/'result/stream-latest.json').write_text(json.dumps(data,indent=2),encoding='utf8')
                self.send_response(200);self.end_headers();self.wfile.write(b'OK');return
            if self.path=='/infer':
                result=json.dumps(infer_rgb(data)).encode()
                self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(result)));self.end_headers();self.wfile.write(result);return
            name=data['id']
            if not re.fullmatch(r'(probe_)?(train|val|test)_r\d{2}_\d{3}',name):raise ValueError('Invalid sample name')
            for key in ['rgb','label']:
                prefix='data:image/png;base64,'
                if not data[key].startswith(prefix):raise ValueError('Expected PNG')
                b=base64.b64decode(data[key][len(prefix):],validate=True)
                if not b.startswith(b'\x89PNG\r\n\x1a\n'):raise ValueError('Invalid PNG')
                (ROOT/'raw'/f'{name}.{key}.png').write_bytes(b)
            (ROOT/'raw'/f'{name}.json').write_text(json.dumps(data['meta'],indent=2),encoding='utf8')
            self.send_response(200);self.end_headers();self.wfile.write(b'OK')
        except Exception as e:self.send_error(400,str(e))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--port',type=int,default=8197);args=p.parse_args()
    print(f'Vision preview http://127.0.0.1:{args.port}',flush=True);ThreadingHTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
