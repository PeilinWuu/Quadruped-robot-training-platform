declare module 'playcanvas/scripts/esm/gsplat/gsplat-relighting.mjs' {
 import { Script, Layer, StandardMaterial } from 'playcanvas'
 export class GSplatRelighting extends Script {
  layer:Layer
  update():void
  configureMaterial(material:StandardMaterial):void
 }
}
