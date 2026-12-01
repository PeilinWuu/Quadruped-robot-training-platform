"""Persistent local RGB flame segmenter. One JSON request and response per line."""
import base64
import contextlib
import json
import os
import sys
import time

import cv2
import numpy as np
import torch
from ultralytics import YOLO

model_path = sys.argv[1]
with contextlib.redirect_stdout(sys.stderr):
    model = YOLO(model_path)
device = 0 if torch.cuda.is_available() else "cpu"
print(json.dumps({"ready": True, "device": str(device), "model": "YOLO11n-seg"}), flush=True)

for line in sys.stdin:
    try:
        request = json.loads(line)
        data_url = request.get("image", "")
        if not isinstance(data_url, str) or not data_url.startswith("data:image/"):
            raise ValueError("Expected an inline image data URL")
        raw = base64.b64decode(data_url.split(",", 1)[1], validate=True)
        if not raw or len(raw) > 2_000_000:
            raise ValueError("Image payload outside 1 byte..2 MB")
        image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.shape[0] < 64 or image.shape[1] < 64:
            raise ValueError("Image decode failed or dimensions are too small")
        if image.shape[0] > 1080 or image.shape[1] > 1920:
            raise ValueError("Image dimensions exceed 1920x1080")
        with contextlib.redirect_stdout(sys.stderr):
            if device != "cpu":
                torch.cuda.synchronize()
            start = time.perf_counter()
            result = model.predict(image, imgsz=640, device=device, retina_masks=True,
                                   conf=0.1, verbose=False)[0]
            if device != "cpu":
                torch.cuda.synchronize()
            elapsed = (time.perf_counter() - start) * 1000
        regions = []
        if result.masks is not None:
            for polygon, score in zip(result.masks.xy, result.boxes.conf.cpu().numpy()):
                regions.append({"confidence": float(score),
                                "polygon": [[float(x), float(y)] for x, y in polygon]})
        print(json.dumps({"model": "YOLO11n-seg", "device": str(device),
                          "width": int(image.shape[1]), "height": int(image.shape[0]),
                          "inferenceMs": elapsed, "regions": regions}, separators=(",", ":")), flush=True)
    except Exception as error:
        print(json.dumps({"error": str(error)}, separators=(",", ":")), flush=True)
