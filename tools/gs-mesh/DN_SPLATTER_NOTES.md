# DN-Splatter / AGS-Mesh source review for office_01

Reviewed 2026-09-14, upstream commit
`97588b4290128ce7ba6fdbfaac3020b42b17de4c`.
Read-only sparse source checkout: `tmp/dn-splatter-reference/`.
No upstream training environment installed and no current GS or mesh replaced.

## Findings

1. `dn_splatter/dn_model.py:485` uses gsplat `RGB+ED` expected depth. Our
   application uses nearest alpha-accepted picking-fragment depth. These are
   different depth definitions. Comparing them on identical poses is a more
   fundamental experiment than merely switching mesh exporters. Expected depth
   is not automatically correct at foreground/background mixtures.
2. `regularization_strategy.py:124` and `:195` combine depth/normal constraints
   with a penalty on the smallest Gaussian scale. This encourages surface-like
   geometry during training. Those benefits cannot be applied retrospectively
   by running an exporter on an arbitrary SOG asset.
3. `scripts/depth_normal_consistency.py:111` defaults to a 20-degree mismatch
   threshold between depth-derived normals and monocular predicted normals.
   Coordinate frame and normal orientation must match. We can derive normals
   from saved depth, but those are not independent geometric supervision.
   External normal prediction can help as a prior, not a ground-truth sensor.
4. `scripts/isooctree_dn.py:330` implements relative truncation, view-distance
   and normal-direction weighting, and a two-pass reference-normal approach.
   In the fusion pass the base weight is proportional to facing cosine/depth;
   additional normal agreement particularly downweights incompatible negative
   TSDF contributions. This is more specific than generic multiview voting.
   Open3D's existing legacy `integrate` call does not expose arbitrary per-pixel
   weights: continuous weighting needs a custom integrator or this exporter.
5. The IsoOctree script uses surface samples as an adaptive subdivision hint.
   It also contains a back-mask heuristic for holes due to truncation at coarse
   cells. These are candidates for controlled comparison, not guarantees of
   correct free space, preserved doorways, or missing geometry recovery.
6. `export_mesh.py:931` uses the same Open3D ScalableTSDFVolume family as our
   prototype (defaults 1cm voxel, 3cm truncation). Its postprocessing threshold
   is at least 50 triangles and otherwise based on the 50th-largest connected
   component. This can remove important isolated obstacles and should not be
   copied into a navigation/collision asset without a retention audit.

## Concrete mask probe on our saved depths

Reproduce with:

```powershell
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/probe-dn-depth-filter.py
```

All 192 fusion-candidate frames were evaluated, including the four views later
excluded from fusion. Denominator: 57,921,317 finite depth pixels in [0.15,12]
scene units. No meshing was performed in this probe.

| Rule | Kept pixels | Fraction of range-valid input |
| --- | ---: | ---: |
| Current jump threshold 0.10 + 0.03 * nearer depth | 52,665,466 | 90.93% |
| Upstream-style relative threshold 0.005, full resolution | 31,260,090 | 53.97% |
| Relative threshold 0.02 | 41,791,882 | 72.15% |
| Relative threshold 0.05 | 48,611,450 | 83.93% |

The upstream sample-hint path scales the threshold by pixel stride; its
full-resolution projection path uses 0.005. This probe isolates the
full-resolution rule, not the full AGS-Mesh pipeline. More retained pixels do
not establish higher accuracy; fewer pixels may remove noise or real support.
Given our existing holes, stronger masking alone is not a justified fix.

Detailed per-frame results: `tmp/gs-mesh-validation/office_01/dn-splatter-mask-probe.json`.

## Recommended next controlled experiments

Keep a common camera set, geometry bounds, collision benchmarks and output
versions. Preserve the original mesh and every raw extraction before cleaning.

1. Add coverage at the confirmed floor gap and a thin-obstacle region. Compare
   current picking depth with a calibrated expected-depth render of the same
   existing Gaussians, without claiming either renderer supplies ground truth.
2. For stable depth regions, estimate camera-facing normals and test orientation
   and cross-view consistency. Use an explicit unknown state for insufficient
   evidence; do not turn every rejected depth pixel into free space.
3. Compare ordinary TSDF with normal-aware weighted fusion at matched geometry
   resolution. Report both retained support and false/extra surfaces.
4. Try IsoOctree only after establishing input depth/normal validity. Its file
   adapter assumes particular filenames, normal conventions, camera metadata,
   and millimetre depth scaling; our metre-valued float32 files need conversion.
5. Re-run floor support, checked door/obstacle cases and the fixed envelope
   routes. Do not select a winner solely on smoothness or triangle count.

Retraining DN-Splatter is a later option if original images, poses, usable
depth/normal priors and training resources are available. Re-rendered images of
the same GS do not add independent evidence about missing real geometry.

## Pinned source links

- [Renderer](https://github.com/maturk/dn-splatter/blob/97588b4290128ce7ba6fdbfaac3020b42b17de4c/dn_splatter/dn_model.py#L485)
- [Training regularization](https://github.com/maturk/dn-splatter/blob/97588b4290128ce7ba6fdbfaac3020b42b17de4c/dn_splatter/regularization_strategy.py#L124)
- [Depth/normal confidence](https://github.com/maturk/dn-splatter/blob/97588b4290128ce7ba6fdbfaac3020b42b17de4c/dn_splatter/scripts/depth_normal_consistency.py#L111)
- [Normal-aware meshing](https://github.com/maturk/dn-splatter/blob/97588b4290128ce7ba6fdbfaac3020b42b17de4c/dn_splatter/scripts/isooctree_dn.py#L330)
- [Open3D export and cleanup](https://github.com/maturk/dn-splatter/blob/97588b4290128ce7ba6fdbfaac3020b42b17de4c/dn_splatter/export_mesh.py#L931)
