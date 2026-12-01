import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import {createLabMiddleware} from './thermal-lab-server.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
export default defineConfig({root:fileURLToPath(new URL('.',import.meta.url)),publicDir:false,
  plugins:[{name:'thermal-render-lab',configureServer(server){server.middlewares.use(createLabMiddleware());}}],
  server:{host:'127.0.0.1',port:8208,strictPort:true,fs:{allow:[root]}},
  build:{outDir:fileURLToPath(new URL('../../outputs/fire_episode_v3/thermal-render-web',import.meta.url)),emptyOutDir:true,
    rollupOptions:{input:fileURLToPath(new URL('./thermal-lab.html',import.meta.url))}}});
