import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {ModelGateway} from './model-gateway.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),data=join(root,'outputs/fire_episode_v2');
const rows=fs.readFileSync(join(data,'candidates/steps.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
// A development observation at tick 60. No case labels or reference action sent.
const input=structuredClone(rows.find(r=>r.input.proprioception.tick===60).input);
const assets=JSON.parse(fs.readFileSync(join(data,'candidates/assets.json'),'utf8'));
for(const p of input.packets)if(p.valid){const ref=assets[p.image.sha256];p.image='data:image/png;base64,'+fs.readFileSync(join(data,ref.path)).toString('base64');}
const gateway=new ModelGateway();console.log(JSON.stringify(await gateway.decide(input),null,2));
