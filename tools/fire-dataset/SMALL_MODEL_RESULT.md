# Small model pilot result

Completed on the local RTX 4060 Laptop using PyTorch 2.5.1, seed 42.
Outputs: `D:/interiorgs_data/fire-learning/pilot-v1/small-model-v2/`.
First experiment retained in `small-model-v1/`.

## What ran

A 12,711-parameter, four-layer 3D convolutional residual network with SiLU.
This is a supervised conditional predictor, not diffusion and not a U-Net.
Inputs: current three-channel state, seven scene/ignition channels, five controls.
Predicted residual is scaled by the time interval. Solid channels are masked by
the original surface support. Training used 330 input-selected 32-cubed patches,
one per pair, batch size 8, Adam lr .001, fixed 12 epochs. Validation used the 30
lower-ignition pairs on the same geometry, also one input-selected patch per pair.
No patches were selected using the future target. The patch origin rule and
normalization are implemented in dataset.py.

Teacher forcing: every prediction receives the actual previous state. No full-grid
or autoregressive rollout quality, rendered appearance, physical validity or
cross-scene generalization has been demonstrated.

## Results

Mean absolute errors in encoded coordinates (lower is better). Gas active mask is
the union of current/target absolute encoded fuel > .02; solid metrics use the
original support. Metrics aggregate voxel errors across all 30 validation patches.

| Metric | Copy-current baseline | v1 | v2 |
|---|---:|---:|---:|
| Active gas proxy MAE | .058889 | .051475 | .051561 |
| Solid temperature MAE | .015803 | .013564 | .015124 |
| Remaining inventory MAE | .002088 | .002475 | .001228 |
| All-voxel gas proxy MAE | .002669 | .012141 | .004371 |

V2 active errors improve over persistence by about 12.4%, 4.3%, and 41.2%.
However, all-voxel gas error remains about 64% worse than persistence. Background
leakage is therefore still unresolved; this is not an overall successful simulator
replacement. These are patch metrics, not whole-scene scores.

V1 used mean active per-channel MSE + .1 * all-voxel MSE. V2 replaces the latter
with 3 * separately averaged gas-background MSE. Validation exposed the v1 issue
and informed this revision, so it is a development set, not an untouched test set.
No further hyperparameter search was performed. V2 training/evaluation/checkpoint
work took 8.13 seconds after disk cache preparation; cache creation is excluded.
Peak PyTorch allocated CUDA memory was 142,974,976 bytes (not total GPU usage).

## Artifacts and checks

`model.pt`: trained weights and configuration.
`results.json`: full training history and both metric masks.
`validation_examples.npz`: first eight actual validation inputs, targets and predictions.
`train_small.py`: final v2 implementation; loader cache is reused from v1.
Checkpoint was reloaded into an independent model and predictions matched.
Training losses and validation predictions were checked finite.

Next useful experiment: save full velocity-inclusive states for all sequences and
evaluate a multi-step rollout against persistence, with separately reported
background false signal. A three-channel instantaneous state does not uniquely
determine the teacher's velocity-dependent next state. More scenes are needed
before attempting a held-out-scene claim.
