import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Navigation,replay} from './episode.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),data=path.join(root,'outputs/fire_episode_v1');
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const nav=new Navigation(JSON.parse(fs.readFileSync(path.join(data,'navigation.json'))));
assert.equal(hash(path.join(root,nav.data.source)),nav.data.sourceSha256,'apartment changed');
const volume=JSON.parse(fs.readFileSync(path.join(data,'volume/metadata.json')));
assert.equal(hash(volume.pyroLook.referenceHip),volume.pyroLook.referenceSha256,'source HIP changed');
for(const frame of volume.frames)assert.equal(hash(path.join(data,'volume',frame.file)),frame.sha256,frame.file);
const folders=process.argv.slice(2).length?process.argv.slice(2):fs.readdirSync(path.join(data,'runs')).map(n=>path.join(data,'runs',n));
const results=[];
for(const folder of folders){
 const file=path.join(folder,'episode.json');if(!fs.existsSync(file))continue;
 const log=JSON.parse(fs.readFileSync(file));assert.deepEqual(replay(log,nav).state(),log.final,'replay '+file);
 assert.equal(log.observations.length%3,0,'incomplete sensor group');
 for(let i=0;i<log.observations.length;i+=3){
  const group=log.observations.slice(i,i+3);assert.deepEqual(group.map(o=>o.sensorId),['fixed-rgb','robot-rgb','robot-thermal']);
  assert.equal(new Set(group.map(o=>o.tick)).size,1);assert.equal(new Set(group.map(o=>o.simTime)).size,1);
  for(const o of group){assert.equal(o.tick*.05,o.simTime);assert.equal(hash(path.join(folder,o.image.file)),o.image.sha256);assert.ok(o.valid);}
 }
 results.push({run:path.basename(folder),scenario:log.config.scenario,reignite:log.config.reignite,commands:log.commands.length,images:log.observations.length,replay:true,outcome:log.final.outcome});
}
console.log(JSON.stringify({volumeFrames:volume.frames.length,apartmentSha256:nav.data.sourceSha256,runs:results},null,2));
