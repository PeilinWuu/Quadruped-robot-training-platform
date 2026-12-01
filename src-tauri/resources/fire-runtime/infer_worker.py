"""Application-owned, persistent local RGB worker; stdout contains JSON only."""
import os,sys,json,base64,time,contextlib
os.environ['YOLO_CONFIG_DIR']='D:/interiorgs_data/fire-vision/config'
protocol=sys.stdout
with contextlib.redirect_stdout(sys.stderr):
    import cv2,numpy as np,torch
    from ultralytics import YOLO
    model=YOLO(sys.argv[1])
for line in sys.stdin:
    try:
        request=json.loads(line)
        raw=base64.b64decode(request['rgb'].split(',',1)[1],validate=True)
        rgb=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
        if rgb is None or rgb.shape!=(360,640,3):raise ValueError('Expected 640x360 RGB')
        with contextlib.redirect_stdout(sys.stderr):
            torch.cuda.synchronize();start=time.perf_counter()
            result=model.predict(rgb,imgsz=640,device=0,retina_masks=True,conf=.1,verbose=False)[0]
            torch.cuda.synchronize();elapsed=(time.perf_counter()-start)*1000
        mask=np.zeros((360,640),np.uint8)
        if result.masks is not None:mask=result.masks.data.any(dim=0).to(torch.uint8).cpu().numpy()
        visible=mask>0;rgb[visible]=(.55*rgb[visible]+.45*np.array([220,110,30])).astype(np.uint8)
        cv2.drawContours(rgb,cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)[0],-1,(220,110,30),1)
        ok,image=cv2.imencode('.jpg',rgb,[cv2.IMWRITE_JPEG_QUALITY,92])
        if not ok:raise ValueError('JPEG encode failed')
        regions=[]
        if result.masks is not None:
            for xy,score in zip(result.masks.xy,result.boxes.conf.cpu().numpy()):
                regions.append({'confidence':float(score),'polygon':xy.tolist()})
        response={'image':'data:image/jpeg;base64,'+base64.b64encode(image).decode(),'regionCount':len(result.boxes),'inferenceMs':elapsed,'regions':regions}
    except Exception as error:response={'error':str(error)}
    protocol.write(json.dumps(response)+'\n');protocol.flush()
