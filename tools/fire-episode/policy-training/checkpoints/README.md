# Frozen Step 2A policy checkpoints

The four model weight files in this directory were trained with seed 20261202 on the audited public dataset generated from independent random fire processes. Training used 170 approved train episodes and 49 approved validation episodes; the manifest records episode splits, replay tolerances, provenance hashes and decision counts. Thresholds and temperatures were selected only on validation data.

Each model JSON stores its exact weight SHA-256, feature contract, input width, calibration and hybrid escalation thresholds. training-manifest.json binds the trained models to the dataset manifest SHA-256. dataset-manifest.json provides the corresponding audit record without carrying raw episode images or traces.

Variants:
- mlp_reactive: current pose, candidate geometry and current public pixel/thermal measurements only; no task ledger, cross-frame deltas or elapsed time.
- mlp_ledger: single-step MLP with public ledger and history-derived features, while temporal deltas are zeroed.
- gru_pixel: recurrent policy with public pixel/thermal features and task history.
- gru_pixel_yolo: recurrent policy with the same input plus local RGB segmentation summaries.

All inputs use the allowlisted public feature schema in ../feature-schema.json; all outputs are masked against currently legal actions. The local models make no cloud calls. H_hybrid adds a maximum of two validation-gated cloud escalations per episode.
