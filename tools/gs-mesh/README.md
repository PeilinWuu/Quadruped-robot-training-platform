# Existing GS asset to triangle mesh: first validation

This isolated experiment reuses the application's `GaussianDepthCapture` and
PlayCanvas 2.21.1 GS-only picking pass. It does not modify the production viewer,
retrain GS, use collision proxy boxes, or include robot/fire geometry.

## Result on 2026-09-14

Input: `D:/interiorgs_data/office_01/scene_yup.sog`.

Output directory: `tmp/gs-mesh-validation/office_01/` (local, ignored by Git).

- 195 captured views, each 640 x 480 float32 depth.
- 192 fusion candidates; 4 near-surface views rejected; 188 fused.
- 3 separate camera poses reserved for same-GS reprojection checks.
- TSDF voxel length 0.03, truncation 0.12, maximum depth 12, alpha clip 0.3.
- Raw mesh: 1,124,884 vertices, 2,001,270 triangles.
- Cleaned mesh: 1,045,131 vertices, 1,928,601 triangles.
- `room_mesh_raw.ply`: original extracted geometry, before component removal.
- `room_mesh.ply`: components below 50 triangles removed; no hole filling or smoothing.
- `room_mesh.glb`: same cleaned geometry, plain material, no baked GS appearance.
- `manifest.json`: asset hash, depth files, camera poses/projections and capture details.
- `comparison.png`: GS RGB, input depth, and extracted mesh normals from three views.
- `report.json`: mesh topology, bounds, fusion settings and reprojection measurements.

PLY readback preserved the triangle count. Khronos glTF Validator reported zero
errors and zero warnings for the generated GLB. Existing depth/thermal shader
tests passed (3 files, 6 tests).

## What this verifies

The existing asset and depth implementation can generate a real triangle mesh.
The GS depth is camera-forward Z in scene units, decoded from the engine's
nearest alpha-accepted picking fragment. It is neither a depth visualization
image nor an expected/median composited GS depth estimate.

The camera stays stationary until two completed depth readbacks arrive before
exporting each frame, discarding an in-flight frame from the preceding pose.
The manifest stores column-major PlayCanvas camera-world matrices. Fusion uses
`OpenCV cameraWorld = PlayCanvas cameraWorld @ diag(1,-1,-1,1)`, then inverts
that matrix for Open3D. Pixel-centre intrinsics come from the actual projection.

## Quality limits

This is a geometry extraction proof, not collision/nav certification. The mesh
has noisy surfaces and holes, and is not watertight (182,445 boundary edges).
The table, sofa, and curtain reference depth coverage was respectively 98.60%,
99.18%, and 64.87%. The curtain bookmark looks upwards; the missing ceiling
shows that current sampling is insufficient there. There are also fragments
outside the principal room bounds; no manually defined room crop was applied.

Median absolute depth differences on covered reference pixels were 0.0176,
0.0129, and 0.0182 scene units; the 95th percentiles were 0.6157, 0.1164, and
0.3173. These measure consistency with held-out views of the **same GS model**,
not physical accuracy. Scene units are treated as metres from the existing
asset conventions, without independent scale calibration. Tiny-component
removal can remove genuine small obstacles, so retain the raw mesh.

## Reproduce (PowerShell, repository root)

Start the development server in one terminal:

```powershell
node node_modules/vite/bin/vite.js --host 127.0.0.1
```

Capture and fuse in another terminal:

```powershell
node scripts/capture-gs-mesh-depth.mjs
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/fuse-gs-mesh-depth.py tmp/gs-mesh-validation/office_01
```

The existing `fire_gaussian_win` environment has Open3D 0.19.0, NumPy, and
Pillow. The capture runner uses the bundled Playwright and headless Edge with
GPU support. Configure `PLAYWRIGHT_MODULE` if its installed location differs.

Optional capture environment variables: `GS_MESH_ASSET`, `GS_MESH_OUTPUT`, and
`GS_MESH_BASE_URL`. The default camera list is specific to office_01; other
assets require suitable camera positions. Re-running overwrites experiment
files in the selected output directory.

Fusion options: `--voxel 0.03 --depth-max 12`. The script stores both raw and
cleaned meshes and does not modify the source GS asset.

## Collision audit and review

The first collision audit is in
`tmp/gs-mesh-validation/office_01/collision-audit/`:

- `index.html` / `README.md`: human-readable findings, scope and limitations.
- `report.json`, `routes.json`, `ground.csv`, and NPZ files: reproducible data.
- `collision_audit.png`: floor support, annotation comparisons and route map.
- `inspection-views/`: additional GS depth/RGB views and mesh comparisons.
- `manual-review.json`: confirmed examples and inconclusive camera views.

Run the independent geometric tests and rebuild the report:

```powershell
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/test-gs-mesh-collision.py
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/build-gs-collision-report.py
```

For the 3D replay, the ignored local GS copy at
`public/gs/local/collision-review.sog` must match `scene_yup.sog`. It was copied
for this experiment. With Vite running, open:

`http://127.0.0.1:5173/tools/gs-mesh/collision-review.html`

This replays saved full-envelope collision results; it is not a live collision
solver or articulated physics simulation. GS/Mesh/overlay modes, clear/blocked
route selection, and report image loading are checked by:

```powershell
node scripts/verify-gs-collision-review.mjs
```

Additional inspection capture accepts `GS_MESH_CAMERAS`, a JSON array of
`{name, position, target, split:"validation"}` entries. To reproduce the saved
inspection views, use the audit's `inspection-cameras.json` and a separate
`GS_MESH_OUTPUT` directory; do not overwrite the original fusion captures.

Outcome: 13,422 / 18,409 nominal floor candidates pass the nine-ray support
proxy; 4,375 have at least one missing surface hit. Among 64 route attempts,
20 are blocked, 1 has no surface intersection, and 43 start in intersection
and are excluded from valid transit tests. 42 speed/timestep combinations
agree with the whole-path swept-volume query. These are geometry checks, not
navigation success rates. The report preserves annotation uncertainties and
identifies a GS-depth-present/mesh-missing floor patch for follow-up.

## V2: coverage and expected-depth experiments

Outputs are isolated in `tmp/gs-mesh-validation/office_01-v2/`. The recommended
trial is `coverage-preserve/room_mesh.ply` (plus the identical-geometry GLB).
The replay now has a version selector; use `?version=coverage-preserve` to open
this candidate. `office_01-v2/index.html` compares all five variants.

The uniform supplement contains 125 views (25 downward + 100 low oblique),
105 of which survive the existing near-surface rejection. The baseline 188
accepted views remain. The original 3 validation views and 9 inspection views
are held out from integration. Additional viewpoints are still observations
of the same GS, not independent evidence of real geometry.

```powershell
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/prepare-gs-mesh-v2.py
$env:GS_MESH_CAMERAS='tmp/gs-mesh-validation/office_01-v2/cameras.json'
$env:GS_MESH_OUTPUT='tmp/gs-mesh-validation/office_01-v2/extra-views'
node scripts/capture-gs-mesh-depth.mjs
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/fuse-gs-mesh-depth.py tmp/gs-mesh-validation/office_01 --additional-input tmp/gs-mesh-validation/office_01-v2/extra-views --additional-input tmp/gs-mesh-validation/office_01/collision-audit/inspection-views --output tmp/gs-mesh-validation/office_01-v2/coverage-preserve --voxel .03 --min-component-faces 0
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/test-gs-mesh-collision.py --mesh-dir tmp/gs-mesh-validation/office_01-v2/coverage-preserve
$env:GS_MESH_REVIEW_VERSION='coverage-preserve'
node scripts/verify-gs-collision-review.mjs
```

Other fusion variants use the same input arguments: `coverage` uses defaults
(.03 voxel, .12 truncation, minimum 50 faces); `fine` uses `.02` voxel,
`--sdf-trunc .06 --min-component-faces 0`. The fine candidate changes several
parameters and is not a voxel-size-only ablation.

Expected depth requires the installed original 3DGS CUDA rasterizer and native
`3dgs_explicit.ply`. Run `scripts/render-gs-expected-depth.py` after creating
`coverage`, then fuse its `expected-depth` output with `.03` voxel and
`--min-component-faces 0`. It computes weighted Z / accumulated alpha, rejects
alpha below .7, and runs synthetic depth/axis checks. It changes source
encoding and renderer as well as depth definition. Validation references
remain the original held-out PlayCanvas picking depths. No DN-Splatter
retraining or learned normals are used.

Audit each variant with `test-gs-mesh-collision.py --mesh-dir <variant-dir>`;
then `scripts/build-gs-mesh-v2-report.py` regenerates the comparison from the
saved reports. The baseline script outputs are preserved.

Measured outcome: support rises from 13,422 to 15,101 of 18,409 fixed candidate
patches (72.91% to 82.03%). 1,789 positions gain support and 110 lose it.
Missing-surface patches fall from 4,375 to 2,243. The selected candidate has
2,235,935 faces and deliberately retains small components, including possible
noise. 64 routes: 15 blocked, 1 clear, 48 initially intersecting (excluded from
valid transit tests); all 42 sampled speed/timestep checks agree with their
whole-path sweep. This improves floor continuity but does not establish
overall collision accuracy or navigation readiness.

## V3 full-scene release

Local deliverables are in `data/gs-mesh/office_01-v3/` (ignored generated data),
with `dense/room_mesh.ply` and `.glb` as the primary collision-research assets.
`light/` is for display: small components are preserved, but large-component
simplification still has sampled local errors up to about 9 cm. Source GS,
original mesh and V2 are unchanged. Replay: `?version=v3-dense` or `v3-light`.

V3 development experiments and raw inputs remain under
`tmp/gs-mesh-validation/office_01-v3/`. The sequence is reproducible with:

1. `prepare-gs-mesh-targeted.py`, then capture its `targeted-cameras.json` into
   `extra-views` using the capture script's environment variables.
2. Fuse V2 `coverage-preserve` plus V3 `extra-views` into V3 `targeted`, using
   3 cm voxels / 12 cm truncation and `--min-component-faces 0`.
3. `refine-gs-depth-consistency.py --input <targeted> --output <targeted-consistent>`,
   then fuse the filtered directory with the same parameters. 444 views survive.
4. `finish-gs-mesh.py <targeted-consistent> <final-dense> --iterations 3 --max-move .01`.
   For `light-preserved`, additionally use `--triangles 1000000 --preserve-small-components`.
5. Audit each candidate with `test-gs-mesh-collision.py --mesh-dir <directory>`.
   `prepare-gs-mesh-fresh-validation.py` fixes 16 new poses (seed 20260915);
   capture to `fresh-validation` and use `evaluate-gs-mesh-fresh.py <directories...>`.
6. `check-gs-mesh-simplification.py --candidate light-preserved`, then
   `package-gs-mesh-v3.py` builds local assets, provenance and the comparison report.
   Set `GS_MESH_REVIEW_VERSION=v3-dense` / `v3-light` and run the replay verifier.

The confidence gate rejects a point only when at least three spatially distinct
cameras contradict it and contradictions exceed twice the support count; grazing
depth normals can lower the contradiction count to two. A surface behind an
observed occluder is unknown, not contradicted. The tolerance is 6 cm + 1% of
projected depth. This is binary masking before ordinary TSDF, not normal-weighted
or continuously confidence-weighted integration. Small component preservation
also preserves possible floating noise. The main smoothing fixes boundary
vertices, caps displacement at 1 cm and preserves topology.

Relative to V2, the dense release reduces missing floor patches from 2,243 to
904, but support improves only from 82.03% to 82.42%: 680 positions improve and
608 regress. The fixed probes were used to target cameras and are development
data. Sixteen new unfused GS views improve aggregate coverage from 97.95% to
99.41%, and <=10 cm depth agreement over all valid reference pixels from 88.03%
to 89.71%. These remain same-GS consistency measurements. Dense: 2,514,031 faces;
light: 999,998 faces. Both pass 42 speed/step checks; their 64 route classifications
agree, with 45 initially intersecting routes excluded from valid transit tests.
No physical collision or real-robot navigation readiness is established.

## V4 GS2Mesh / GauStudio adapter experiments

The deliverables and comparison are in `data/gs-mesh/office_01-v4/`. V3 remains
the reference; `?version=v4-median` opens the new full-scene candidate. The
`local-median/` and `stereo-dlnr/` outputs cover three local regions only.

Pinned upstream sources:
- GS2Mesh `560f3e8a2349aaad24fe9444ef1ca2770aeec5ab` (`tmp/gs2mesh-sparse`).
- DLNR `c10475fe30ff198781ecc7c712c24c781ff05096` (`tmp/dlnr-reference`).
- GauStudio `132d749d863f11a6f158aa10c617ea4afc5b7268` (`tmp/gaustudio-reference`).

`scripts/build-gaustudio-probe.cmd` builds the official GauStudio rasterizer
in its checkout, without installing it over the application's renderer. It
uses conda CUDA 11.8 and MSVC 14.44 with compiler/STL version checks overridden;
`check-gaustudio-camera.py` verifies two-layer median depths and analytic stereo
disparity. This successful local probe is not general compiler compatibility
certification. `einops==0.8.1` and `opt_einsum==3.4.0` are installed with `--no-deps`
into the V4 `python-deps` directory. Official DLNR Middlebury weights are in
V4 `weights/`; the SHA256 is recorded in the output comparison.

```powershell
.\scripts\build-gaustudio-probe.cmd
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/check-gaustudio-camera.py
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/probe-gs2mesh-gaustudio.py --mode stereo
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/infer-gs2mesh-probe.py
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/probe-gs2mesh-gaustudio.py --mode median
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/probe-gs2mesh-gaustudio.py --mode median --cameras tmp/gs-mesh-validation/office_01-v4/stereo-pairs --output tmp/gs-mesh-validation/office_01-v4/local-median
```

Fuse each generated depth directory with `fuse-gs-mesh-depth.py <directory>
--min-component-faces 0`, keeping 3 cm voxels and 12 cm truncation. Audit the
full-scene `gaustudio-median` with the collision script and fresh-view evaluator.
`report-gs2mesh-gaustudio.py` packages all comparisons. Set
`GS_MESH_REVIEW_VERSION=v4-median` and run the browser verifier.

This is not a complete reproduction of either paper. GauStudio's original CLI
uses VDBFusion (no matching distribution in this Windows environment); our
comparison uses its upstream median renderer plus matched Open3D integration.
GS2Mesh inference uses its 10-iteration, bidirectional 3-pixel consistency logic,
but native PLY RGB, fixed 12 cm camera separation and our .15..12 m depth range.
No masking networks or original scene-radius-based depth limits are applied.

Measured full-scene median candidate: 86.62% ground support, 776 missing patches,
versus V3's 82.42% and 904. There are 965 newly supported and 193 regressed
positions. However fresh-view <=10 cm agreement drops from 89.71% to 88.56%,
so it does not replace V3. Local stereo yields 415/415 supported central-floor
probes, versus 359/415 for matched local median, but thin-leg stereo retains
only 65.33% of pixels on average and door consistency is worse. It is not
expanded to a full-scene stereo reconstruction. References remain same-GS and
approximate annotations; none of these values certify physical geometry.

## V5 evidence-supported floor experiment

`data/gs-mesh/office_01-v5/floor/` contains the incremental floor candidate;
review with `?version=v5-floor`. The prior V3 and V4 assets remain available.
`repair-gs-supported-floor.py` estimates a near-horizontal plane from 223
translated camera positions in the V4 median-depth inputs. Cells need three
camera votes and low height dispersion. 75,528 near-floor vertices are snapped
by at most 2.5 cm; 18 small supported missing cells receive planar patches.
Every original triangle reaching 4 cm or higher is preserved exactly, including
its below-threshold vertices. This protects the existing 5..55 cm collision band.
Six pre-existing local stereo floor views agree with the plane on their selected
near-floor points, but provide same-GS consistency rather than physical truth.

Run the repair script, collision audit and fresh-view evaluator, then
`package-gs-floor-v5.py`. `combine-gs-floor-obstacles.py` records a rejected
hybrid: joining V3 obstacles to the new floor increased boundary gaps.
`register-gs-floor-v5.py` registers the replay version idempotently.

V4 -> V5: floor support 86.62% -> 86.72%, missing patches 776 -> 772,
fresh-view <=10 cm agreement 88.56% -> 88.73%. 83 floor positions gain support
and 63 regress. All obstacle reference outcomes, route classifications and
contact fractions match V4 exactly; 42 speed checks pass. This is a modest
floor refinement, not a solution for remaining thin obstacles or floating
fragments. Patches are not guaranteed to form a watertight stitched surface.

## 主应用 V5 Mesh 实时碰撞

主应用 `SimulationView` 的“机器人碰撞”工具栏默认使用 V5 Mesh；原空气墙可切换对比。`robotMotionPlaybackService` 的移动和转向约束接入 `MeshCollider`，不是离线结果回放。

- 资产：`public/mesh-collision/office_01-v5/{metadata.json,collider.bin}`。二进制约 50 MB，保存 V5 的全部 2,162,953 个原三角面与 BVH，不删小碎片。二进制不提交 Git。
- 重建：`D:/anaconda/envs/fire_gaussian_win/python.exe scripts/build-mesh-collider.py`（输入为已生成的 `data/gs-mesh/office_01-v5/floor/room_mesh.ply`）。生产构建会复制这两个文件到 dist。
- 固定朝向平移采用连续三角面/OBB SAT，可检测端点都不相交时的穿越；转向使用不超过 0.01 弧度的小段保守包络。碰撞后停止，不做沿墙滑动。
- 平面包络 0.76 × 0.36 m；垂直范围为机身参考高度 ±0.25 m，下界不低于场景名义地面 +0.05 m。5 cm 以下不用于障碍检测；原贴地服务继续负责显示高度，没有足端动力学或悬空坠落模拟。
- 起点相交时停止运动，不自动移出障碍。“移到 Mesh 测试起点”显式把机器人放到门前并启用 WASD/QE。模型校准变换被换算到同一场景坐标系；特别的缩放/倾斜校准可能使起点不再空闲。
- Mesh 未就绪或加载失败时暂停移动/转向；可以重试或显式选择原空气墙。其他场景不启用 office_01 碰撞资产。
- 验证：`C:/node.exe --import tsx scripts/verify-live-mesh-collider.ts` 对比全部 64 条离线审计路线；`C:/node.exe scripts/verify-app-mesh-collision.mjs` 在主应用页面通过真实键盘事件验证拦截、倒退、开关和重定位。浏览器集成测试只模拟登录响应，不修改真实账户或认证逻辑。
- 开发浏览器首页默认展示本地 `public/gs/local/collision-review.sog`（office_01 Y-up）；桌面应用继续使用场景库当前选中的 SOG。
