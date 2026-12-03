"""Persistent stdin/stdout inference worker for audited high-level policy checkpoints."""
import json, pathlib, sys, time
import numpy as np
import torch
from torch import nn

class GRU(nn.Module):
 def __init__(self,n,actions=12):
  super().__init__();self.gru=nn.GRU(n,64,batch_first=True);self.head=nn.Sequential(nn.Linear(64,48),nn.ReLU(),nn.Linear(48,actions))
 def forward(self,x):return self.head(self.gru(x)[0][:,-1])
class MLP(nn.Module):
 def __init__(self,n):
  super().__init__();self.net=nn.Sequential(nn.Linear(n,96),nn.ReLU(),nn.Dropout(.1),nn.Linear(96,64),nn.ReLU(),nn.Linear(64,12))
 def forward(self,x):return self.net(x)
path=pathlib.Path(sys.argv[1]);variant=sys.argv[2];meta=json.loads(path.with_suffix('.json').read_text(encoding='utf-8'));device=torch.device('cuda' if torch.cuda.is_available() else 'cpu')
variant='mlp_ledger' if variant=='mlp_no_history' else variant
model=(MLP(meta['inputWidth']) if variant in ('mlp_ledger','mlp_reactive') else GRU(meta['inputWidth'],len(meta['actions']))).to(device);model.load_state_dict(torch.load(path,map_location=device,weights_only=True));model.eval()
print(json.dumps({'ready':True,'variant':variant,'device':str(device),'inputWidth':meta['inputWidth']}),flush=True)
for line in sys.stdin:
 try:
  req=json.loads(line);seq=np.asarray(req['sequence'],dtype=np.float32)
  if seq.ndim!=2 or seq.shape[0]<1 or seq.shape[0]>256 or seq.shape[1]!=meta['inputWidth'] or not np.isfinite(seq).all():raise ValueError('invalid public feature sequence')
  x=torch.from_numpy(seq.copy()).to(device).unsqueeze(0) if variant not in ('mlp_ledger','mlp_reactive') else torch.from_numpy(seq[-1].copy()).to(device).unsqueeze(0)
  if device.type=='cuda':torch.cuda.synchronize()
  start=time.perf_counter()
  with torch.inference_mode(): logits=model(x).flatten()/float(meta['temperature']);probs=torch.softmax(logits,0)
  if device.type=='cuda':torch.cuda.synchronize()
  elapsed=(time.perf_counter()-start)*1000;values=probs.detach().cpu().numpy();order=np.argsort(-values);entropy=float(-(values*np.log(np.maximum(values,1e-12))).sum()/np.log(len(values)))
  print(json.dumps({'variant':variant,'device':str(device),'inferenceMs':elapsed,'probabilities':values.tolist(),'top1':int(order[0]),'confidence':float(values[order[0]]),'margin':float(values[order[0]]-values[order[1]]),'entropy':entropy},separators=(',',':')),flush=True)
 except Exception as e:print(json.dumps({'error':str(e)},separators=(',',':')),flush=True)
