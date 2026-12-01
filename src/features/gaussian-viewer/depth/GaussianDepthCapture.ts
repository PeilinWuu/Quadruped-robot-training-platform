import { Application, Entity, Layer, Picker } from 'playcanvas'
import type { RenderTarget, Texture, MeshInstance } from 'playcanvas'
import { decodeGsDepth, gsDepthPreview } from './gsDepthPreview'
import type { GaussianDepthFrame } from '../types'
import { thermalPreview } from '../thermal/thermalPreview'

// Full-frame readback adapter for pinned PlayCanvas 2.21.1 Picker internals.
// Public Picker only exposes single-pixel depth. Keep this dependency isolated.
interface DepthPickerBuffers {
  depthBuffer: Texture; renderTargetDepth: RenderTarget
  renderPass: { execute(): void; _pickMeshInstances: Map<number, MeshInstance> }
}
export class GaussianDepthCapture {
  private readonly picker: Picker
  private readonly app: Application
  private readonly camera: Entity
  private readonly layer: Layer
  private busy = false
  private disposed = false
  private generation = 0
  private lastCapture = 0
  private sequence = 0
  active = false
  gpuSequence = 0
  gpuCameraWorld: number[] = []
  get texture(): Texture { return (this.picker as unknown as DepthPickerBuffers).depthBuffer }
  get status(): 'ready' | 'off' | 'unavailable' { return this.active ? 'ready' : this.failed ? 'unavailable' : 'off' }
  private failed = false
  frame: GaussianDepthFrame | null = null
  constructor(app: Application, camera: Entity, layer: Layer) {
    this.app = app; this.camera = camera; this.layer = layer
    this.picker = new Picker(app, 640, 360, true)
    const pass = (this.picker as unknown as DepthPickerBuffers).renderPass
    const execute = pass.execute.bind(pass)
    pass.execute = () => {
      // Engine picking normally relies on splat order. A depth map needs the
      // nearest accepted fragment, independent of asynchronous RGB sorting.
      const materials = new Set([...pass._pickMeshInstances.values(), ...this.layer.meshInstances].map(mi => mi.material))
      const previous = [...materials].map(material => ({ material, write: material.depthWrite, test: material.depthTest }))
      for (const { material } of previous) { material.depthWrite = true; material.depthTest = true; material.setParameter('alphaClip', gsDepthPreview.alphaClip) }
      try { execute() } finally {
        for (const { material, write, test } of previous) { material.depthWrite = write; material.depthTest = test }
      }
    }
  }
  renderGpu(enabled: boolean, fullResolution = true): void {
    this.active = false
    if (this.disposed || !enabled) return
    try {
      const width = fullResolution ? this.app.graphicsDevice.width : Math.min(640, this.app.graphicsDevice.width)
      const height = Math.max(1, Math.round(width * this.app.graphicsDevice.height / this.app.graphicsDevice.width))
      this.app.root.syncHierarchy()
      this.app.scene.gsplat.alphaClip = gsDepthPreview.alphaClip
      this.picker.resize(width, height)
      this.picker.prepare(this.camera.camera!, this.app.scene, [this.layer])
      if (!this.texture) throw new Error('GS_DEPTH_BUFFER_UNAVAILABLE')
      this.gpuCameraWorld = Array.from(this.camera.getWorldTransform().data)
      this.active = true; this.failed = false; this.gpuSequence++
    } catch (error) {
      this.failed = true
      gsDepthPreview.publish(null, error instanceof Error ? error.message : 'GS_DEPTH_FAILED')
      if (thermalPreview.enabled) { thermalPreview.clear(); thermalPreview.publish(null, 'GS 深度不可用，热像已暂停') }
    }
  }
  update(): void {
    if (this.busy || this.disposed || !this.active || !(gsDepthPreview.enabled || thermalPreview.enabled) || performance.now() - this.lastCapture < 200) return
    this.lastCapture = performance.now()
    void this.capture()
  }
  async observationDepth():Promise<{width:number;height:number;values:Float32Array;cameraWorld:number[]}|null>{
    if(this.disposed||!this.active)return null
    const buffers=this.picker as unknown as DepthPickerBuffers,generation=this.generation
    const width=buffers.depthBuffer.width,height=buffers.depthBuffer.height
    const near=this.camera.camera!.nearClip,far=this.camera.camera!.farClip,cameraWorld=this.gpuCameraWorld.slice()
    try{
      // Enqueue readback now, while the RGB frame and this depth target agree.
      const bytes=await buffers.depthBuffer.read(0,0,width,height,{renderTarget:buffers.renderTargetDepth,immediate:true})
      if(this.disposed||generation!==this.generation)return null
      return {width,height,values:decodeGsDepth(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength),width,height,near,far),cameraWorld}
    }catch{return null}
  }
  private async capture(): Promise<void> {
    this.busy = true
    const generation = this.generation
    const camera = this.camera.camera!
    const buffers = this.picker as unknown as DepthPickerBuffers
    const width = buffers.depthBuffer.width, height = buffers.depthBuffer.height
    const near = camera.nearClip, far = camera.farClip
    const timestampMs = performance.now()
    const cameraWorld = Array.from(this.camera.getWorldTransform().data)
    const projection = Array.from(camera.projectionMatrix.data)
    const thermalSnapshot = thermalPreview.snapshot()
    try {
      const bytes = await buffers.depthBuffer.read(0, 0, width, height, { renderTarget: buffers.renderTargetDepth, immediate: true })
      if (this.disposed || generation !== this.generation || !(gsDepthPreview.enabled || thermalPreview.enabled)) return
      const values = decodeGsDepth(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), width, height, near, far)
      const previewWidth = Math.min(640, width)
      const previewHeight = Math.max(1, Math.round(previewWidth * height / width))
      const preview = new Float32Array(previewWidth * previewHeight)
      for (let y = 0; y < previewHeight; y++) for (let x = 0; x < previewWidth; x++) {
        preview[y * previewWidth + x] = values[Math.min(height - 1, Math.floor((y + .5) * height / previewHeight)) * width + Math.min(width - 1, Math.floor((x + .5) * width / previewWidth))]
      }
      this.frame = { width: previewWidth, height: previewHeight, values: preview, sequence: ++this.sequence, timestampMs }
      if (gsDepthPreview.enabled) gsDepthPreview.publish(this.frame)
      if (thermalSnapshot) {
        const w = Math.min(Array.isArray(thermalSnapshot)?192:128, previewWidth), h = Math.max(1, Math.round(w * previewHeight / previewWidth))
        const depth = new Float32Array(w * h)
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          depth[y*w+x] = preview[Math.min(previewHeight-1,Math.floor((y+.5)*previewHeight/h))*previewWidth+Math.min(previewWidth-1,Math.floor((x+.5)*previewWidth/w))]
        }
        void thermalPreview.render({width:w,height:h,depth,cameraWorld,projection,sequence:this.sequence,timestampMs},thermalSnapshot)
      }
    } catch (error) {
      if (!this.disposed && generation === this.generation) gsDepthPreview.publish(null, error instanceof Error ? error.message : 'GS_DEPTH_FAILED')
      if (!this.disposed && generation === this.generation && thermalPreview.enabled) { thermalPreview.clear(); thermalPreview.publish(null, 'GS 深度读取失败，热像已暂停') }
    } finally {
      this.busy = false
      if (this.disposed) this.picker.destroy()
    }
  }
  clear(): void { this.active = false; this.generation++; this.frame = null; gsDepthPreview.publish(null); thermalPreview.clear() }
  dispose(): void { this.disposed = true; this.clear(); if (!this.busy) this.picker.destroy() }
}
