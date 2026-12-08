# DEMO01: independent living-room showcase

The source is on the existing sofa seat/back junction beside the floor lamp,
at `[5.50, 0.59, -2.15]` metres. The initial public target map still contains only
`tv` and `stove`. The commander must ground an image pixel and register the visual
target before the frozen GC-GRU can navigate or suppress.

## Reproduce the two Houdini caches

Use a valid Houdini 22.0.429 license and the project's existing SideFX
Flame-with-Smoke reference HIP. The scripts do not substitute analytic textures
or copy old fire frames when Houdini is unavailable. Ordinary Python needs the
existing `numpy` and `trimesh` packages for collision export.

From the repository root in PowerShell:

```powershell
node tools/fire-episode/showcase/audit-location.mjs
python tools/fire-episode/showcase/prepare_collision.py
$demoHython = 'C:\Program Files\Side Effects Software\Houdini 22.0.429\bin\hython.exe'
& $demoHython -j 8 tools/fire-episode/showcase/bake_demo_fire.py
& $demoHython -j 8 tools/fire-episode/showcase/bake_demo_spray.py
```

Both Hython scripts accept `--reference <absolute reference.hip>` and
`--output <directory>`. Defaults use the already installed reference under
`D:/interiorgs_data/houdini-gs/chair-material-v1/reference/` and write exclusively
to `outputs/fire_demo_showcase/`. All frames are solved at 24 Hz; exported fire is
60 frames at 6 Hz, agent spray 30 frames at 12 Hz. The latter is advected density
and velocity, with zero fuel/temperature and no emission in the browser shader.

The fire solve uses the actual GLB triangles as a static collision SDF. Geometry,
layout, reference HIP and implementation hashes accompany the solve reports.
Exports reuse `tools/houdini-fire-test/export_browser.py` and its fixed-grid,
fixed-scale RGBA8 `houdini-pyro-browser-v1` contract. Each frame and metadata file
has a SHA-256; the browser checks every frame before use. These are artistic Pyro
fields, not calibrated fire or high-pressure extinguisher physics.

Restart Vite after creating caches so its static allowlist sees the new files.
Select **DEMO01 · 客厅实景灭火演示** in the workspace. Missing caches produce an
explicit bake-required message. Other scenes do not load showcase volumes.

The nozzle attaches to `rig.robotRoot`; its local forward is the Go2's +X axis.
During suppression it follows the public registered target position. Spray is
transformed from nozzle-local +Z into that ray and raymarched with scene-depth
clipping. It fades over 0.4 simulated seconds after the action. Equipment and
spray are visible only in spectator/fixed RGB, never robot RGB or thermal.
Thermal and mask passes shade the original sofa triangles within a local footprint.
RGB retains the original furniture material; there is no added opaque box.
Only DEMO01 aims its fixed camera at the sofa. The layout audit checks its image
frustum, first opaque hit and three reachable work candidates.

DEMO01's action-conditioned flame fade and residual smoke are confined to its
environment branch. Existing D/H/OOD definitions and all frozen weights remain
unchanged. Run logs go to `outputs/fire_demo_showcase/runs/`; previews belong in
`outputs/fire_demo_showcase/preview/`. Neither binary caches nor run archives
belong in Git. A source-only test pass does not imply a successful Pyro bake or
real-cloud browser acceptance.

## Historical table acceptance (2026-12-08, superseded display layout)

Hython 22.0.429 successfully baked both caches. Fire: 29×42×28, 60 frames,
8,184,960 frame bytes. Spray: 24×24×56, 30 frames, 3,870,720 frame bytes.
The spray uses local +Z Pyro wind/velocity transport; the solved visible density
extends about 1.34 m. The browser remains responsible for orienting this local
cache toward the public registered target.

The one real Qwen3.8-Max run triggered at 6 s and returned a visual directive.
It failed honestly as unresolved at 28.10 s: the clicked pixel grounded on the
floor, 0.754 m from the source, with 10 units of misapplied resource. Replay
maximum difference was zero and browser runtime errors were empty.

The showcase's rendered opaque surface is now also included in its depth rays.
DEMO01 alone opts into a local warm-change seed search bounded to 2% of the
shorter image edge (11 pixels at 960×540); existing scenes retain the original
4-pixel default. Static warm surfaces cannot redirect the ray. Reusing the
unchanged archived commander response, the revised browser execution grounded
within 0.150 m and reported controlled at 33.35 s, with zero misapplied resource,
zero false clearance and zero replay difference. This is **zero-cloud response
replay**, not a new real-cloud evaluation. A revised real-cloud acceptance and
final commit remain pending permission for one additional run.

`node tools/fire-episode/showcase/summarize-acceptance.mjs` audits both records
and cache checksums, writing `outputs/fire_demo_showcase/acceptance.{md,json}`.
The original run is kept unchanged under `runs/2026-12-08T09-25-46-119Z-138447df/`;
response replay is separate in `offline-replay/`. Preview filenames distinguish
the real sensor frame from offline response-replay captures. Latest source
checks: 138/138 fire tests and typecheck pass.

## Sofa revision (2026-12-08)

Uses 0.025 m Pyro/export spacing and the chair reference fuel-driven morphology,
with irregular pulsating seat/back source patches and actual room collision SDF.
The reference Pyro Bake ramp, intensity and smoke scale are exported directly.
Historical table-run reports above remain historical evidence, not sofa acceptance.

The sofa fire cache is 73×96×68 at 6 fps, 60 frames / 114,370,560 frame bytes;
the atlas height is 6528. The existing spray cache remains 24×24×56, 30 frames
at 12 fps / 3,870,720 frame bytes. The renderer increases spray extinction and
scattering for visibility, without changing the sensor channel exclusions.

The first real sofa run incorrectly reported normal at 14.50 s (false clearance).
After correcting the DEMO01-only fixed camera and exposure mapping, the one
authorized retry triggered the RGB sentinel at 6 s (4392 warm-change pixels).
Qwen3.8-Max returned a visual directive at `[0.43, 0.58]`, grounding to
`[5.400502, 0.547317, -2.144016]`, 0.10843 m from the authored source.
The lower surface-hit height left the horizontal registration sample patch with
insufficient robot-height visibility: zero observation and zero work candidates.
The retry ended safely as unresolved at 8.90 s, before any suppression, with
zero misapplied resource and no false clearance. Its one cloud call took 2864 ms,
using 3583 tokens. Browser errors were empty and atomic replay difference was zero.

A third real DEMO01 episode used nine visibility samples distributed 8, 16
and 24 cm above the public surface hit. The anchor itself stays at the depth
hit. The run registered three observation and three work poses, reached its
work pose directly, sprayed twice and reported controlled at 43.50 s after
spaced public verification. Localization error was 0.10843 m, misapplied
resource and maximum replay difference were both zero. The single Qwen3.8-Max
call took 2.291 s. Fire tests passed 139/139 and typecheck passed.

The sofa acceptance script audits all three run logs and writes the separate
`outputs/fire_demo_showcase/sofa-acceptance.{md,json}` files. The original live
spectator capture was obscured by a wall. `preview/sofa-spray-spectator.png`
shows the accepted run reconstructed at tick 220 from its atomic actions,
using an unobstructed spectator camera. Both captures are retained locally.
