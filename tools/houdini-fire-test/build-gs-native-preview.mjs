import {build} from 'esbuild';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
const out='D:/interiorgs_data/houdini-gs/gs-native-teacher-v1/web';
await mkdir(out,{recursive:true});
await build({entryPoints:['tools/houdini-fire-test/viewer.js'],bundle:true,format:'esm',target:'es2022',outfile:out+'/viewer.js',sourcemap:true,external:['node:worker_threads'],define:{'import.meta.env.DEV':'true','import.meta.env.PROD':'false'},loader:{'.png':'dataurl','.svg':'dataurl'}});
let html=await readFile('tools/houdini-fire-test/index.html','utf8');
await writeFile(out+'/index.html',html);
console.log(out);
