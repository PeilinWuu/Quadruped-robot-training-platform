// Offline layout audit only. Never imported by a policy or model gateway.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {Navigation} from '../episode-v2.mjs';
import {CandidateEpisode} from '../candidate-episode.mjs';
import {VisualGeometry,visualTargetRegistration} from '../visual-geometry.mjs';
const root=new URL('../../../',import.meta.url),read=p=>JSON.parse(fs.readFileSync(new URL(p,root)));
const layout=JSON.parse(fs.readFileSync(new URL('demo-layout.json',import.meta.url)));
const geometry=read('outputs/fire_app_demo/candidate-geometry.json');
const nav=new Navigation(read('outputs/fire_episode_v1/navigation.json'));
const bytes=fs.readFileSync(new URL('outputs/fire_app_demo/visual-geometry.bin',root));
const depth=new VisualGeometry(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),{});
const e=new CandidateEpisode(nav,structuredClone(geometry));
e.registerVisualTarget(visualTargetRegistration({anchor:layout.sourcePosition,geometry,depthGeometry:depth}));
const work=e.candidates().candidates.filter(c=>c.target==='visual_target_1'&&c.role==='work');
const delta=layout.sourcePosition.map((v,i)=>v-layout.fixedCamera.position[i]),distance=Math.hypot(...delta);
const hit=depth.raycast(layout.fixedCamera.position,delta.map(v=>v/distance));
const normalize=v=>{const length=Math.hypot(...v);return v.map(n=>n/length);},dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const forward=normalize(layout.fixedCamera.target.map((v,i)=>v-layout.fixedCamera.position[i]));
const right=normalize([-forward[2],0,forward[0]]),up=[right[1]*forward[2]-right[2]*forward[1],right[2]*forward[0]-right[0]*forward[2],right[0]*forward[1]-right[1]*forward[0]];
const tangent=Math.tan(65*Math.PI/360),z=dot(delta,forward);
const pixel=[.5+dot(delta,right)/(z*tangent*960/540)/2,.5-dot(delta,up)/(z*tangent)/2];
if(z<=0||pixel.some(v=>v<.08||v>.92))throw Error('showcase source is outside the usable fixed-camera image');
if(!hit||Math.abs(hit.distance-distance)>.15||work.length<2)throw Error('showcase source must be on a visible reachable furniture surface');
const report={schema:'showcase-location-audit-v1',sourcePosition:layout.sourcePosition,fixedCamera:layout.fixedCamera,sourcePixel:pixel,surfaceHit:hit.position,
 surfaceOffset:Math.abs(hit.distance-distance),workCandidates:work,
 apartmentSha256:nav.data.sourceSha256,navigationSha256:createHash('sha256').update(fs.readFileSync(new URL('outputs/fire_episode_v1/navigation.json',root))).digest('hex'),
 scope:'Offline scene authoring audit; source coordinates never enter commander or GC inputs before public visual grounding.'};
const output=new URL('outputs/fire_demo_showcase/location-audit.json',root);fs.mkdirSync(new URL('.',output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2));
console.log(fileURLToPath(output));console.log(JSON.stringify(report));
