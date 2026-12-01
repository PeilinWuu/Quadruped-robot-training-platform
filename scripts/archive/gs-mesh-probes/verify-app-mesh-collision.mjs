import fs from 'node:fs/promises';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs')).href);
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-gpu','--use-angle=d3d11']});
const out='data/gs-mesh/office_01-v5/floor/collision-audit';
try {
 const page=await browser.newPage({viewport:{width:1600,height:1100}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 // Only authentication is a browser-test fixture; real UI, GS, model, collision and motion modules run.
 await page.route('**/api/auth/me',r=>r.fulfill({json:{user:{id:1,username:'mesh-test',email:'test@example.invalid',displayName:'Mesh integration test',role:'user',createdAt:''}}}));
 await page.goto('http://127.0.0.1:5173/');
 await page.getByRole('button',{name:'移到 Mesh 测试起点'}).waitFor({timeout:120000});
 await page.waitForFunction(async()=>{const {robotCollisionService:c}=await import('/src/services/robot-collision/robotCollisionService.ts');return c.sceneAvailable&&c.meshPhase==='ready'&&!!c.testSpawn},undefined,{timeout:120000});
 await page.evaluate(async()=>{const {robotMotionPlaybackService:m}=await import('/src/services/robot-motion-playback/robotMotionPlaybackService.ts');window.motion=m;m.onPose(p=>window.currentRobotPose=p)});
 await page.getByRole('button',{name:'移到 Mesh 测试起点'}).click();
 await page.getByRole('checkbox',{name:'显示碰撞范围'}).check();
 const start=await page.evaluate(()=>currentRobotPose.rootPosition);
 // Real key events drive application update frames.
 await page.locator('body').click({position:{x:5,y:5}});
 await page.keyboard.down('w');
 await page.waitForTimeout(3000);
 await page.waitForFunction(async()=>{const {robotCollisionService:c}=await import('/src/services/robot-collision/robotCollisionService.ts');return c.blocked?.includes('三角面')},undefined,{timeout:30000});
 await page.keyboard.up('w');
 const stopped=await page.evaluate(()=>currentRobotPose.rootPosition);
 await page.keyboard.down('w');await page.waitForTimeout(500);await page.keyboard.up('w');
 const repeated=await page.evaluate(()=>currentRobotPose.rootPosition);
 if(stopped[2]-start[2]<.05||Math.abs(repeated[2]-stopped[2])>.003)throw new Error('Keyboard motion did not stop at mesh: '+JSON.stringify({start,stopped,repeated}));
 await page.screenshot({path:out+'/application-mesh-collision.png',fullPage:true});
 await page.keyboard.down('s');await page.waitForTimeout(650);await page.keyboard.up('s');
 const reverse=await page.evaluate(()=>currentRobotPose.rootPosition);
 if(reverse[2]>=stopped[2]-.03)throw new Error('Cannot reverse away from collision');
 await page.getByRole('checkbox',{name:'启用碰撞'}).uncheck();
 await page.locator('body').click({position:{x:5,y:5}});
 await page.keyboard.down('w');await page.waitForTimeout(1800);await page.keyboard.up('w');
 const disabled=await page.evaluate(()=>currentRobotPose.rootPosition);
 if(disabled[2]<=stopped[2]+.03)throw new Error('Disable collision did not release motion');
 await page.getByRole('checkbox',{name:'启用碰撞'}).check();
 await page.getByRole('button',{name:'移到 Mesh 测试起点'}).click();
 await page.selectOption('[aria-label="碰撞来源"]','boxes');
 await page.selectOption('[aria-label="碰撞来源"]','mesh');
 if(errors.length)throw new Error(errors.join('\n'));
 await fs.writeFile(out+'/application-mesh-qa.json',JSON.stringify({auth:'isolated browser fixture',errors,start,stopped,repeated,reverse,disabled},null,2));
 console.log('Main application keyboard movement, mesh stop, reverse, disable, mode switch and relocation passed.');
}finally{await browser.close()}
