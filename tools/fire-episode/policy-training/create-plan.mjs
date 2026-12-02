import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {createEpisodePlan} from './sampler.mjs';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const args=Object.fromEntries(process.argv.slice(2).map(v=>{const [k,x]=v.replace(/^--/,'').split('=');return[k,x??true];}));
const plan=createEpisodePlan({train:Number(args.train??160),val:Number(args.val??40),seed:args.seed===undefined?undefined:Number(args.seed)});
if(!/^[a-z0-9][a-z0-9-]{0,59}$/.test(args.batch??''))throw Error('--batch=<id> is required');
const out=path.join(root,'outputs/fire_app_demo/policy_training',args.batch);fs.mkdirSync(out,{recursive:true});
const file=path.join(out,'episode-plan.json');fs.writeFileSync(file,JSON.stringify(plan,null,2)+'\n',{flag:'wx'});process.stdout.write(`${file}\n${plan.episodes.length} independent episodes (${plan.counts.train} train, ${plan.counts.val} val)\n`);
