import { BoundingBox, Entity } from 'playcanvas'
import type { Application, RenderComponent } from 'playcanvas'
import { Go2MeshRig } from '../../src/features/gaussian-viewer/robot/Go2MeshRig'
import { Go2VisualAssetCache } from '../../src/features/gaussian-viewer/robot/Go2VisualAssetCache'
import { GO2_JOINT_NAMES } from '../../src/features/gaussian-viewer/robot/go2RigDefinition'

/** Visual only: collision remains the audited swept box, not these triangles. */
export async function createReviewGo2(app: Application) {
  const root = new Entity('Collision review Go2')
  app.root.addChild(root)
  const cache = new Go2VisualAssetCache(app)
  const rig = new Go2MeshRig(app, root, cache)
  rig.applyPose({ sequence: 1, simulationTime: 0, wallTime: 0,
    rootPosition: [0, 0, 0], rootOrientation: [0, 0, 0, 1],
    joints: GO2_JOINT_NAMES.map((name, i) => ({ name, position: [0, .8, -1.6][i % 3] })),
  })
  const deadline = performance.now() + 60000
  while (rig.getStatus().phase === 'loading' && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  if (rig.getStatus().phase !== 'ready') {
    rig.dispose(); cache.dispose(); root.destroy()
    throw new Error('Go2 官方网格加载失败，请检查本地模型资源')
  }
  // Measure the standing visual at scale 1; place its soles at nominal y=0.
  // Do not snap to reconstructed floor: that would conceal holes and height errors.
  const bounds = new BoundingBox()
  let first = true
  for (const render of root.findComponents('render') as RenderComponent[]) {
    let enabled = true
    for (let node = render.entity; node && node !== root; node = node.parent as Entity) {
      if (!node.enabled) { enabled = false; break }
    }
    if (!enabled) continue
    for (const mesh of render.meshInstances) {
      if (first) { bounds.copy(mesh.aabb); first = false } else bounds.add(mesh.aabb)
    }
  }
  if (first) throw new Error('Go2 没有可见网格，无法测量尺度')
  const min = bounds.getMin().clone(), max = bounds.getMax().clone()
  // Route coordinates denote the envelope centre, not the torso's MJCF origin.
  const centreX = (min.x + max.x) / 2, centreZ = (min.z + max.z) / 2
  rig.robotRoot.setLocalPosition(-centreX, -min.y, -centreZ)
  return { root, rig, dimensions: [max.x-min.x, max.y-min.y, max.z-min.z],
    localBounds: { min: [min.x-centreX, 0, min.z-centreZ], max: [max.x-centreX, max.y-min.y, max.z-centreZ] },
    setPose(x: number, z: number, yaw: number) {
      root.setPosition(x, 0, z); root.setEulerAngles(0, -yaw*180/Math.PI, 0)
    },
  }
}
