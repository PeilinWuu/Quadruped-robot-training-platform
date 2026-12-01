// Replay saved RGB-worker outputs through the exact application localizer.
import {readFile,writeFile} from 'node:fs/promises'
import {FireLocalizer} from '../../src/services/room-fire/fireLocalization.ts'
import type {FireObservation} from '../../src/services/room-fire/fireLocalization.ts'
const [input,output]=process.argv.slice(2)
if(!input||!output)throw Error('Usage: replay-localization.ts observations.json result.json')
const rows=JSON.parse(await readFile(input,'utf8')) as Array<FireObservation&{id:string}>
const mapper=new FireLocalizer(),steps=[]
for(const row of rows){mapper.observe(row);steps.push({id:row.id,regions:row.regions.length,views:mapper.views,locations:mapper.locations.map(p=>({...p})),message:mapper.lastMessage})}
await writeFile(output,JSON.stringify({...mapper.export(),steps},null,2))
console.log(JSON.stringify({frames:rows.length,views:mapper.views,locations:mapper.locations},null,2))
