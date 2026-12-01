"""Inspect saved original PNG pixels. This is renderer QA, not a learned estimator."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

directory = Path(sys.argv[1]).resolve()
manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
report = {'schema': 'thermal-pixel-audit-v1', 'batchId': manifest['id'], 'comparisons': [], 'thermal': []}
for condition in manifest['conditions']:
    condition_id = condition['id']
    logs = {engine: json.loads((directory / f'{condition_id}-{engine}' / 'episode.json').read_text(encoding='utf-8'))
            for engine in manifest['engines']}

    def pixels(engine, packet):
        filename = directory / f'{condition_id}-{engine}' / packet['image']['file']
        assert hashlib.sha256(filename.read_bytes()).hexdigest() == packet['image']['sha256']
        image = Image.open(filename).convert('RGB')
        assert image.size == (960, 540)
        return np.array(image, dtype=np.int16)

    rgb = []
    for first, second in zip(logs['v2']['observations'], logs['continuous']['observations']):
        if first['sensorId'] == 'robot-thermal':
            continue
        a, b = pixels('v2', first), pixels('continuous', second)
        delta = np.abs(a - b)
        rgb.append({'tick': first['tick'], 'sensorId': first['sensorId'],
                    'sameHash': first['image']['sha256'] == second['image']['sha256'],
                    'maxChannelDifference': int(delta.max()), 'meanAbsoluteChannelDifference': float(delta.mean()),
                    'changedPixels': int((delta.max(axis=2) > 0).sum())})
    report['comparisons'].append({'condition': condition_id, 'rgb': rgb})
    # Public rendered target-region statistics produced by the geometric mask pass.
    # Independently sample visible warm TV pixels at the shared operate viewpoint;
    # keep this fixed ROI only for later frames at that SAME pose.
    thermal_v2 = [p for p in logs['v2']['observations'] if p['sensorId'] == 'robot-thermal']
    reference = pixels('v2', thermal_v2[2])
    roi = (reference[:, :, 0] > 100) & (reference[:, :, 1] > 80)
    assert int(roi.sum()) > 100
    for engine, log in logs.items():
        rows = []
        for i, packet in enumerate(p for p in log['observations'] if p['sensorId'] == 'robot-thermal'):
            image = pixels(engine, packet)
            same_pose = packet['pose'] == thermal_v2[2]['pose']
            rows.append({'tick': packet['tick'], 'time': packet['simTime'], 'sameOperatePose': same_pose,
                         'meanRedInFixedRoi': float(image[:, :, 0][roi].mean()) if same_pose else None,
                         'maskedRelativeHeat': packet['cues']['tv']['meanHeat'],
                         'visiblePixels': packet['cues']['tv']['visiblePixels']})
        report['thermal'].append({'condition': condition_id, 'engine': engine, 'roiPixels': int(roi.sum()), 'samples': rows})
(directory / 'image-analysis.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'rgbPairs': sum(len(c['rgb']) for c in report['comparisons']),
                  'maxRgbDifference': max(r['maxChannelDifference'] for c in report['comparisons'] for r in c['rgb'])}))
