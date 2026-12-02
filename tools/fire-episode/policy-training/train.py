"""Train the three local temporal/high-level policy variants from audited data."""
import argparse, hashlib, json, pathlib, random
import numpy as np
import torch
import matplotlib.pyplot as plt
from torch import nn

ACTIONS=['survey:tv','survey:stove','moveTo:tv','moveTo:stove','suppressAndVerify:tv','suppressAndVerify:stove','wait:6','wait:12','report:normal','report:controlled','report:unresolved','survey:tv+stove']
MODE_ALIASES={'mlp_no_history':'mlp_ledger'}
FEATURE_SCHEMA=json.loads((pathlib.Path(__file__).resolve().parent/'feature-schema.json').read_text(encoding='utf-8'))
class GRU(nn.Module):
 def __init__(self,n):
  super().__init__();self.gru=nn.GRU(n,64,batch_first=True);self.head=nn.Sequential(nn.Linear(64,48),nn.ReLU(),nn.Linear(48,12))
 def forward(self,x,lengths=None):
  if lengths is None:return self.head(self.gru(x)[0][:,-1])
  packed=nn.utils.rnn.pack_padded_sequence(x,lengths.cpu(),batch_first=True,enforce_sorted=False);_,hidden=self.gru(packed);return self.head(hidden[-1])
class MLP(nn.Module):
 def __init__(self,n):
  super().__init__();self.net=nn.Sequential(nn.Linear(n,96),nn.ReLU(),nn.Dropout(.1),nn.Linear(96,64),nn.ReLU(),nn.Linear(64,12))
 def forward(self,x):return self.net(x)
def load_rows(p): return [json.loads(s) for s in p.read_text(encoding='utf-8').splitlines() if s.strip()]
def remove_temporal(x):
 x=x.copy();x[:,[FEATURE_SCHEMA['names'].index(k) for k in FEATURE_SCHEMA['temporal']]]=0;return x
def main():
 p=argparse.ArgumentParser();p.add_argument('--data',type=pathlib.Path,required=True);p.add_argument('--out',type=pathlib.Path,required=True);p.add_argument('--epochs',type=int,default=80);p.add_argument('--seed',type=int,default=20261202);a=p.parse_args()
 torch.manual_seed(a.seed);np.random.seed(a.seed);random.seed(a.seed);device=torch.device('cuda' if torch.cuda.is_available() else 'cpu')
 train=load_rows(a.data/'train.jsonl');val=load_rows(a.data/'val.jsonl');manifest=json.loads((a.data/'manifest.json').read_text(encoding='utf-8'))
 if manifest.get('forbiddenCaseOverlap')!=0 or manifest.get('episodeSplitOverlap')!=0: raise SystemExit('dataset leakage audit missing/failed')
 if not train or not val or set(r['episodeId'] for r in train)&set(r['episodeId'] for r in val): raise SystemExit('invalid train/validation split')
 for split in ('train','val'):
  if hashlib.sha256((a.data/f'{split}.jsonl').read_bytes()).hexdigest()!=manifest.get(split+'Sha256'): raise SystemExit('dataset hash mismatch')
 if a.epochs<1: raise SystemExit('epochs must be positive')
 width=len(train[0]['features']);
 if width!=len(FEATURE_SCHEMA['names']): raise SystemExit('Python feature schema does not match the browser contract')
 if any(len(x['features'])!=width for x in train+val): raise SystemExit('pixel feature widths differ')
 def build_sequences(rows,yolo=False,reactive=False):
  grouped={}
  for r in rows:
   v=list(map(float,r['features']))
   if reactive:v=[v[FEATURE_SCHEMA['names'].index(name)] for name in FEATURE_SCHEMA['reactive']]
   if yolo:
    ext=r.get('yolo')
    if not isinstance(ext,list) or not ext: raise SystemExit('YOLO variant requires per-decision public YOLO features')
    v+=list(map(float,ext))
   grouped.setdefault(r['episodeId'],[]).append((int(r['step']),v,int(r['actionIndex']),r['legal'],r['supervised']))
  return [sorted(v) for v in grouped.values()]
 tr=build_sequences(train);va=build_sequences(val);tryolo=build_sequences(train,True);vayolo=build_sequences(val,True)
 tr_reactive=build_sequences(train,reactive=True);va_reactive=build_sequences(val,reactive=True)
 def flatten(sequences):return [(np.asarray([x[1] for x in s],dtype=np.float32),np.asarray([x[2] for x in s],dtype=np.int64),np.asarray([x[3] for x in s],dtype=bool),np.asarray([x[4] for x in s],dtype=bool)) for s in sequences]
 tr,va,tryolo,vayolo=map(flatten,(tr,va,tryolo,vayolo))
 tr_reactive,va_reactive=map(flatten,(tr_reactive,va_reactive))
 tr_mlp=[(remove_temporal(xs),ys,mask,supervised) for xs,ys,mask,supervised in tr];va_mlp=[(remove_temporal(xs),ys,mask,supervised) for xs,ys,mask,supervised in va]
 a.out.mkdir(parents=True,exist_ok=True)
 def examples(sequences):return [(xs[:i],int(ys[i-1]),legal[i-1]) for xs,ys,legal,supervised in sequences for i in range(1,len(xs)+1) if supervised[i-1]]
 train_pixel=examples(tr);val_pixel=examples(va);train_yolo=examples(tryolo);val_yolo=examples(vayolo)
 def batch(examples,indices,recurrent):
  rows=[examples[i] for i in indices];lengths=torch.tensor([len(x) for x,_,_ in rows],dtype=torch.long,device=device)
  if recurrent:
   width=rows[0][0].shape[1];x=torch.zeros((len(rows),int(lengths.max()),width),device=device)
   for i,(seq,_,_) in enumerate(rows):x[i,:len(seq)]=torch.as_tensor(seq,device=device)
  else:x=torch.as_tensor(np.stack([seq[-1] for seq,_,_ in rows]),device=device)
  y=torch.tensor([label for _,label,_ in rows],device=device);mask=torch.as_tensor(np.stack([m for _,_,m in rows]),device=device);return x,y,lengths,mask
 def fit(name,model,trainseq,valseq):
  train_examples=examples(trainseq);val_examples=examples(valseq);recurrent=name.startswith('gru');model.to(device);opt=torch.optim.AdamW(model.parameters(),lr=.001,weight_decay=1e-4);lossfn=nn.CrossEntropyLoss();history={'trainLoss':[],'valLoss':[],'valAccuracy':[]};best=float('inf');beststate=None
  for epoch in range(a.epochs):
   model.train();losses=[];order=np.random.permutation(len(train_examples))
   for start in range(0,len(order),64):
    x,y,lengths,mask=batch(train_examples,order[start:start+64],recurrent);opt.zero_grad();loss=lossfn(model(x,lengths) if recurrent else model(x),y);loss.backward();nn.utils.clip_grad_norm_(model.parameters(),1.0);opt.step();losses.append(loss.item())
   model.eval();vl=[];correct=total=0
   with torch.no_grad():
    for start in range(0,len(val_examples),128):
     x,y,lengths,mask=batch(val_examples,list(range(start,min(start+128,len(val_examples)))),recurrent);z=model(x,lengths) if recurrent else model(x);vl.extend(lossfn(z,y).detach().cpu().numpy().reshape(-1).tolist());correct+=int((z.argmax(-1)==y).sum());total+=len(y)
   mean=float(np.mean(vl));history['trainLoss'].append(float(np.mean(losses)));history['valLoss'].append(mean);history['valAccuracy'].append(correct/max(1,total))
   if mean<best:best=mean;beststate={k:v.detach().cpu().clone() for k,v in model.state_dict().items()}
  model.load_state_dict(beststate);model.eval()
  # Scalar temperature is fitted on validation logits, never on holdout/dev cases.
  logits=[];labels=[];masks=[]
  with torch.no_grad():
   for start in range(0,len(val_examples),128):
    x,y,lengths,mask=batch(val_examples,list(range(start,min(start+128,len(val_examples)))),recurrent);logits.append((model(x,lengths) if recurrent else model(x)).detach());labels.append(y);masks.append(mask)
  z=torch.cat(logits).masked_fill(~torch.cat(masks),-1e5);y=torch.cat(labels);log_t=torch.zeros((),device=device,requires_grad=True);cal=torch.optim.LBFGS([log_t],lr=.2,max_iter=50)
  def closure():cal.zero_grad();loss=lossfn(z/torch.exp(log_t).clamp(.05,20),y);loss.backward();return loss
  cal.step(closure);temperature=float(torch.exp(log_t).clamp(.05,20).detach().cpu());confidence=torch.softmax(z.detach()/temperature,dim=-1).max(-1).values.cpu().numpy();pred=z.argmax(-1).cpu().numpy();truth=y.cpu().numpy()
  threshold=1.0;margin_threshold=1.0
  margin_probs=torch.softmax(z.detach()/temperature,dim=-1).topk(2,dim=-1).values
  margins=(margin_probs[:,0]-margin_probs[:,1]).cpu().numpy()
  for candidate in sorted(set(float(x) for x in confidence)):
   selected=confidence>=candidate
   if selected.sum()>=min(20,len(truth)) and float((pred[selected]==truth[selected]).mean())>=.9:threshold=candidate;break
  for candidate in sorted(set(float(x) for x in margins)):
   selected=margins>=candidate
   if selected.sum()>=min(20,len(truth)) and float((pred[selected]==truth[selected]).mean())>=.9:margin_threshold=candidate;break
  exported=MODE_ALIASES.get(name,name)
  modelpath=a.out/f'{exported}.pt';torch.save(model.state_dict(),modelpath);meta={'schema':'fire-policy-model-v1','variant':exported,'inputWidth':model.net[0].in_features if isinstance(model,MLP) else width+(len(train[0].get('yolo') or []) if name.endswith('yolo') else 0),'actions':ACTIONS,'temperature':temperature,'hybridThreshold':threshold,'hybridMarginThreshold':margin_threshold,'hybridThresholdRule':'validation confidence >= threshold retained at least 90% accuracy on >=20 decisions; otherwise threshold 1','hybridMarginThresholdRule':'validation margin >= threshold retained at least 90% accuracy on >=20 decisions; otherwise threshold 1','device':str(device),'bestValLoss':best,'valAccuracy':float((pred==truth).mean()),'bestEpoch':int(np.argmin(history['valLoss']))+1,'featureSchema':FEATURE_SCHEMA['version'],'weightsSha256':hashlib.sha256(modelpath.read_bytes()).hexdigest(),'epochs':a.epochs}
  (a.out/f'{exported}.json').write_text(json.dumps(meta,indent=2)+'\n',encoding='utf-8');(a.out/f'{exported}-curves.json').write_text(json.dumps(history,indent=2)+'\n',encoding='utf-8')
  fig,ax=plt.subplots(figsize=(7,4));ax.plot(history['trainLoss'],label='train');ax.plot(history['valLoss'],label='validation');ax.set(xlabel='epoch',ylabel='cross entropy',title=name);ax.grid(alpha=.25);ax.legend();fig.tight_layout();fig.savefig(a.out/f'{name}-loss.png',dpi=140);plt.close(fig);return meta
 results=[fit('gru_pixel',GRU(width),tr,va),fit('gru_pixel_yolo',GRU(width+len(train[0]['yolo'])),tryolo,vayolo),
  fit('mlp_ledger',MLP(width),tr_mlp,va_mlp),fit('mlp_reactive',MLP(len(FEATURE_SCHEMA['reactive'])),tr_reactive,va_reactive)]
 (a.out/'training-manifest.json').write_text(json.dumps({'schema':'fire-policy-training-v1','seed':a.seed,'device':str(device),'datasetManifestSha256':hashlib.sha256((a.data/'manifest.json').read_bytes()).hexdigest(),'models':results},indent=2)+'\n',encoding='utf-8');print(json.dumps(results,indent=2))
if __name__=='__main__':main()
