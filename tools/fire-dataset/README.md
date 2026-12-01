# GS-conditioned flame field pilot

Status: paused. The active goal is visually convincing, scene-coupled 3D fire
in GS environments, produced offline and played from cached assets.
Runtime simulation, model training, and dataset expansion are not prerequisites.
This directory preserves the earlier pilot for reference. See
[the current fire development guide](../../docs/FIRE_DEVELOPMENT.md).

Actual data: `D:/interiorgs_data/fire-learning/pilot-v1/dataset`.
Python: `D:/anaconda/envs/fire_gaussian_win/python.exe`.

Storage cleanup (2026-09-30): the prepared dataset above, velocity patches,
model weights, metrics and ignition conditions remain. Raw numbered frames in
`pilot-v1/generated_raw` and `velocity-pilot-v1/sequences`, and the old v1
training/validation tensors, were deleted. Their retained manifests describe
historical runs, not currently available raw frames. Regenerating raw sequences
requires a fresh output directory (the generation scripts reject existing ones).

This pilot contains one real GS object (office_01, chair instance 116), two existing
seat-ignition simulations (beta 16 and 48), and two newly computed simulations
(backrest and lower-support ignition, beta 48). It is a pipeline pilot, not a
multi-scene benchmark or calibrated fire dataset.

## Contents

- `scene/gaussians.npz`: original structured PLY vertex attributes for all 2,766
  chair Gaussians and their original row indices. Raw SH/log-scale/rotation/opacity
  properties retain the source PLY convention; they are not silently activated.
- `scene/condition.npz`: original surface-shell support, unsigned distance to it,
  mapped GS DC RGB, explicit color-valid mask, and Gaussian-to-grid correspondences.
- `scene/metadata.json`: source hashes, node-grid coordinate transform, original
  geometry metadata and assumptions. Only 1,972 chair Gaussians have accepted mapping.
- `sequences/*/ignition.npy`: actual initial ignition condition.
- `sequences/*/NNNN.npz`: original float32 numerical fields, native axes XYZ.
- `sequences/*/manifest.json`: per-frame time, source/output hashes, parameters.
- `pairs.jsonl`: next-state pairs with different time intervals explicitly included.
- `manifest.json`: field semantics, numerical ranges, missing data and split warning.
- `validation.json`: integrity/coordinate/source-equivalence and loading checks.
- `field_preview.png`: fixed-range fuel maximum projections, NOT rendered flames.

## Critical semantics

`fuel` is the advected source/appearance coefficient used by this FieryGS solver.
It is not measured fuel concentration or soot density. `wood` is a normalized
solid temperature with ignition threshold 1 and a latch at 1.2, not kelvin.
`occupancy` is remaining solid inventory on the original supported surface shell.
Negative fuel undershoot produced by the solver is retained; do not silently
reinterpret it as physically valid density. The loader uses a reversible signed
asinh transform so these values are not lost.

Only newly generated sequences contain `velocity` (XYZ components in lattice
units/model time) and `gas_temperature_proxy` (solver proxy, not measured kelvin).
No independent soot, gas chemistry, measured material or real gas-solid heat flux
is supplied. Uniform wood is a simulation assumption. Remaining inventory is not
the GS opacity property. Solid support is reconstructed geometry, not GS opacity.

The solver uses dx=1 and dt=.04 in normalized lattice units. Geometric node spacing
is 2/127 in the source's nominal meter coordinate system. These are different
quantities. Saved steps are 2 apart for old cases, 4 apart for new cases. Model time
must not be labeled physical seconds. No material/wind variation is invented.

## Loader

```python
from dataset import FlamePairs
from torch.utils.data import DataLoader
data = FlamePairs('D:/interiorgs_data/fire-learning/pilot-v1/dataset',
                  split='train', patch_size=64)
batch = next(iter(DataLoader(data, batch_size=2, num_workers=0)))
```

`state`, `target`, `delta`: [B,3,X,Y,Z], fuel/wood/occupancy.
`condition`: [B,7,X,Y,Z], surface support, unsigned distance/2, DC RGB (3),
RGB validity, ignition mask. `controls`: beta/200, k, alpha/50, burn_rate, dt_model.
`origin_xyz` preserves patch registration. `delta` is in encoded space; decode the
predicted next state before rendering. Set patch_size=None for the original grid.

Normalization uses fixed declared constants, never held-out statistics:
fuel = asinh(10*x)/asinh(10); wood = x/1.2; occupancy unchanged. Inverse is provided.
No downsampling is performed, avoiding loss of thin supported surfaces.

The common three-channel state omits velocity and is NOT a complete Markov state
of the teacher. Use it for an initial data-loading/appearance prediction baseline;
for robust dynamical prediction use the new full-state sequences and expand their
number, or supply temporal history. A patch also loses information beyond its
boundary. No autonomous rollout accuracy is claimed by these data checks.

## Split

Train: seat_beta16, seat_beta48, backrest (330 pairs).
Validation_same_scene: lower (30 pairs).
This holds out an ignition condition, not geometry. No cross-scene test split
exists. Do not report these results as scene generalization.

## Reproduce

`build_pilot.py generate --case backrest` and `--case lower` create new simulations.
`build_pilot.py build` packages data; `verify_pilot.py` audits them;
`dataset.py D:/interiorgs_data/fire-learning/pilot-v1/dataset` checks real batches.
Creation refuses to overwrite existing output directories. Source assets/caches
are never modified. Reproduction currently requires the recorded local teacher
and GS assets. GPU byte-identical reproducibility has not been established.

Next expansion: additional reconstructed objects with verified surface/GS mapping,
more supported ignition regions, saved velocity at every sequence, and fully held-out
scenes. Do not enlarge the dataset by claiming near-identical frames are new scenes.
