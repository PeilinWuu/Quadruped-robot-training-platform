import type { Application } from 'playcanvas'
export function createGsDamage(app: Application, base: string): Promise<{
 seek(index:number):void
 setMode(mode:'char'|'off'):void
 dispose():void
}>
