import {randomBytes} from 'node:crypto';
import {CASES} from '../suite.mjs';

const scenarios=['tv','tv-benign','stove','stove-abnormal'];
const uniform=(a,b,rng)=>a+(b-a)*rng();
const choice=(values,rng)=>values[Math.floor(rng()*values.length)];
function rngFrom(seed){let x=seed>>>0;return()=>{x=(x+0x6d2b79f5)>>>0;let t=x;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}
const round=(n,d=3)=>Number(n.toFixed(d));
export function normalizedConfig(config){
 return {version:3,scenario:'tv',duration:120,resource:18,speed:.5,cooling:7,smokeDecay:9,effectiveness:1,
  reignite:false,reigniteDelay:6,onset:6,decisionLatency:0,occlusionUntil:0,thermalDropout:null,...config,
  thermalHeatingSeconds:config.thermalHeatingSeconds??4,thermalCoolingSeconds:config.thermalCoolingSeconds??config.cooling??7};
}
export function configFingerprint(config,seed){
 const sorted=Object.fromEntries(Object.entries(normalizedConfig(config)).sort(([a],[b])=>a.localeCompare(b)));
 return JSON.stringify(seed===undefined?sorted:{config:sorted,seed});
}

function sampleOne(index,rng,forbidden,seeds){
 for(let attempt=0;attempt<10000;attempt++){
  const scenario=choice(scenarios,rng),failed= rng()<.12,weak=rng()<.28;
  const config={version:3,scenario,onset:round(uniform(2.5,10,rng)),effectiveness:failed?0:weak?round(uniform(.30,.60,rng)):round(uniform(.65,1,rng)),
   thermalCoolingSeconds:round(uniform(3,22,rng)),thermalHeatingSeconds:round(uniform(1.5,9,rng)),
   decisionLatency:round(choice([0,0,0,.5,1,1.5,2],rng)),occlusionUntil:round(rng()<.22?uniform(2,18,rng):0),
   thermalDropout:rng()<.2?[round(uniform(2,15,rng)),round(uniform(16,32,rng))]:null,
   reignite:rng()<.2,reigniteDelay:round(uniform(5,18,rng))};
  if(scenario==='tv-benign')config.effectiveness=0;
  const seed=1+Math.floor(rng()*0x7ffffffe),key=configFingerprint(config),fingerprint=configFingerprint(config,seed);
  if(!forbidden.has(key)&&!seeds.has(seed)){forbidden.add(key);seeds.add(seed);return {episodeId:`rnd-${String(index+1).padStart(4,'0')}`,seed,config,fingerprint};}
 }
 throw Error('could not sample a unique configuration');
}
export function createEpisodePlan({train=160,val=40,seed}={}){
 if(!Number.isInteger(train)||!Number.isInteger(val)||train<1||val<1)throw Error('train and val episode counts must be positive integers');
 const rootSeed=seed??randomBytes(4).readUInt32LE();if(!Number.isInteger(rootSeed)||rootSeed<0||rootSeed>0xffffffff)throw Error('seed must be an unsigned 32-bit integer');
 const rng=rngFrom(rootSeed),forbidden=new Set(CASES.map(c=>configFingerprint(c.config))),seeds=new Set(CASES.map(c=>c.seed)),rows=[];
 for(let i=0;i<train+val;i++){const row=sampleOne(i,rng,forbidden,seeds);row.split=i<train?'train':'val';rows.push(row);}
 // Assignment is at the whole-episode level; no frame or decision row is split independently.
 const order=rows.slice(0,train);
 for(let i=order.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[order[i],order[j]]=[order[j],order[i]];}
 const disturbed=new Set(order.slice(0,Math.round(train*.275)));
 for(const row of rows)row.perturb=disturbed.has(row);
 return {schema:'fire-policy-episode-plan-v2',rootSeed,splitUnit:'independent-whole-episode',counts:{train,val},episodes:rows};
}
