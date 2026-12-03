
"""Fit Stage 3A models on audited whole-episode splits, with validation-only calibration."""

import argparse
import hashlib
import json
import os
from pathlib import Path

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import matplotlib
import torch
from torch import nn

matplotlib.use("Agg")
import matplotlib.pyplot as plt

HERE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = HERE.parents[2] / "outputs/fire_app_demo/policy_training/gc_stage3a"
SCOPES = {"all": {"tv", "stove"}, "tv_only": {"tv"}, "stove_only": {"stove"}}
SOURCE_SCENARIOS = {"tv": "tv", "tv-benign": "tv", "stove": "stove", "stove-abnormal": "stove"}
TV_SLOT_ACTIONS = {0, 2, 4, 6, 7, 8, 9, 10}
SLOT_ACTIONS = [
    "survey:tv", "survey:stove", "moveTo:tv", "moveTo:stove",
    "suppressAndVerify:tv", "suppressAndVerify:stove", "wait:6", "wait:12",
    "report:normal", "report:controlled", "report:unresolved", "survey:tv+stove",
]


class GoalGRU(nn.Module):
    def __init__(self, input_width, action_width):
        super().__init__()
        self.gru = nn.GRU(input_width, 64, batch_first=True)
        self.head = nn.Sequential(nn.Linear(64, 48), nn.ReLU(), nn.Linear(48, action_width))

    def forward(self, padded, last_step):
        steps, _ = self.gru(padded)
        return self.head(steps[torch.arange(len(steps), device=steps.device), last_step])


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def write_json(file, data):
    file.write_text(json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def load_split(folder, split, manifest, targets):
    file = folder / f"{split}.jsonl"
    if sha(file) != manifest[f"{split}Sha256"]:
        raise ValueError(f"{folder.name} {split} hash mismatch")
    by_episode = {}
    for line in file.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["sourceTarget"] not in targets or SOURCE_SCENARIOS.get(row["sourceScenario"]) != row["sourceTarget"]:
            raise ValueError("cross-target split contaminated")
        episode = by_episode.setdefault(row["episodeId"], [])
        if row["step"] != len(episode) or (episode and episode[0]["sourceTarget"] != row["sourceTarget"]):
            raise ValueError("invalid whole-episode sequence")
        episode.append(row)
    by_target = {
        target: {
            "episodes": sum(rows[0]["sourceTarget"] == target for rows in by_episode.values()),
            "decisions": sum(len(rows) for rows in by_episode.values() if rows[0]["sourceTarget"] == target),
        }
        for target in ("tv", "stove")
    }
    if (
        by_target != manifest["counts"][split]["byTarget"]
        or any(by_target[target]["episodes"] == 0 for target in targets)
    ):
        raise ValueError("target count audit failed")
    return by_episode


def make_tensors(episodes, input_width, action_width, yolo, fixed_slot, device):
    sequences, labels, legal, last_steps = [], [], [], []
    for episode in episodes.values():
        prefix = []
        for row in episode:
            source = row["fixedSlot"] if fixed_slot else row
            vector = source["features"] + (row["yolo"] if yolo else [])
            mask = source["legal"]
            if fixed_slot:
                mask = [allowed and index in TV_SLOT_ACTIONS for index, allowed in enumerate(mask)]
            label = source["actionIndex"]
            if len(vector) != input_width or len(mask) != action_width or not 0 <= label < action_width or not mask[label]:
                raise ValueError("invalid supervised action or feature contract")
            prefix.append(vector)
            if row["supervised"]:
                sequences.append(torch.tensor(prefix, dtype=torch.float32))
                labels.append(label)
                legal.append(mask)
                last_steps.append(len(prefix) - 1)
    padded = nn.utils.rnn.pad_sequence(sequences, batch_first=True)
    if not torch.isfinite(padded).all():
        raise ValueError("non-finite public features")
    return (padded.to(device), torch.tensor(last_steps, device=device),
            torch.tensor(labels, device=device), torch.tensor(legal, dtype=torch.bool, device=device))


def train_variant(args, device, name, scope, yolo=False, fixed_slot=False):
    torch.manual_seed(args.seed)
    folder = args.data / scope
    manifest_file = folder / "manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    schema_file = HERE / "gc-schema.json"
    if (
        manifest["schema"] != "fire-gc-dataset-v1" or manifest["scope"] != scope
        or manifest["featureSchemaSha256"] != sha(schema_file)
        or manifest["episodeSplitOverlap"] != 0 or manifest["forbiddenCaseOverlap"] != 0
    ):
        raise ValueError("unapproved GC dataset")
    train = load_split(folder, "train", manifest, SCOPES[scope])
    validation = load_split(folder, "val", manifest, SCOPES[scope])
    if set(train) & set(validation):
        raise ValueError("train/validation overlap")
    if fixed_slot:
        schema = json.loads((HERE / "feature-schema.json").read_text(encoding="utf-8"))
        actions = SLOT_ACTIONS
    else:
        schema = json.loads(schema_file.read_text(encoding="utf-8"))
        actions = schema["actions"]
    names = schema["names"] + (schema["yolo"] if yolo else [])
    x, t, y, _ = make_tensors(train, len(names), len(actions), yolo, fixed_slot, device)
    vx, vt, vy, vmask = make_tensors(validation, len(names), len(actions), yolo, fixed_slot, device)
    model = GoalGRU(len(names), len(actions)).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=.001, weight_decay=.0001)
    loss_fn = nn.CrossEntropyLoss()
    curves = {"trainLoss": [], "valLoss": [], "valAccuracy": []}
    best_loss = float("inf")
    for epoch in range(args.epochs):
        model.train()
        total = 0.
        for batch in torch.randperm(len(y), device=device).split(64):
            optimizer.zero_grad(set_to_none=True)
            loss = loss_fn(model(x[batch], t[batch]), y[batch])
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.)
            optimizer.step()
            total += loss.item() * len(batch)
        model.eval()
        with torch.no_grad():
            logits = model(vx, vt)
            loss = loss_fn(logits, vy).item()
            accuracy = (logits.masked_fill(~vmask, -1e5).argmax(-1) == vy).float().mean().item()
        curves["trainLoss"].append(total / len(y))
        curves["valLoss"].append(loss)
        curves["valAccuracy"].append(accuracy)
        if loss < best_loss:
            best_loss, best_epoch = loss, epoch + 1
            best_weights = {key: weight.detach().cpu().clone() for key, weight in model.state_dict().items()}
    model.load_state_dict(best_weights)
    with torch.no_grad():
        logits = model(vx, vt).masked_fill(~vmask, -1e5)
    log_temperature = torch.zeros((), device=device, requires_grad=True)
    calibrator = torch.optim.LBFGS([log_temperature], lr=.2, max_iter=50)

    def closure():
        calibrator.zero_grad()
        loss = loss_fn(logits / log_temperature.exp().clamp(.05, 20), vy)
        loss.backward()
        return loss

    calibrator.step(closure)
    temperature = log_temperature.exp().clamp(.05, 20).item()
    weights = args.checkpoints / f"{name}.pt"
    torch.save(best_weights, weights)
    meta = {
        "schema": "fire-gc-model-v1",
        "variant": name,
        "architecture": "GRU(64) + ReLU MLP head(48)",
        "inputWidth": len(names),
        "actions": actions,
        "featureSchema": schema["version"],
        "featureSchemaSha256": sha(schema_file if not fixed_slot else HERE / "feature-schema.json"),
        "datasetManifestSha256": sha(manifest_file),
        "scope": scope,
        "counts": manifest["counts"],
        "bestEpoch": best_epoch,
        "epochs": args.epochs,
        "seed": args.seed,
        "device": str(device),
        "valAccuracy": curves["valAccuracy"][best_epoch - 1],
        "temperature": temperature,
        "weightsSha256": sha(weights),
    }
    if fixed_slot:
        meta["supportedActionIndices"] = sorted(TV_SLOT_ACTIONS)
    write_json(args.checkpoints / f"{name}.json", meta)
    write_json(args.curves / f"{name}-curves.json", curves)
    figure, axis = plt.subplots(figsize=(7, 4))
    for series, label in (("trainLoss", "Train"), ("valLoss", "Validation")):
        axis.plot(range(1, args.epochs + 1), curves[series], label=label)
    axis.set(xlabel="Epoch", ylabel="Cross entropy", title=name)
    axis.legend()
    figure.tight_layout()
    figure.savefig(args.curves / f"{name}-loss.png", dpi=140)
    plt.close(figure)
    print(f"{name} {device} val_accuracy={meta['valAccuracy']:.4f} sha256={meta['weightsSha256']}", flush=True)
    return meta


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DEFAULT_OUTPUT / "dataset")
    parser.add_argument("--checkpoints", type=Path, default=HERE / "gc-checkpoints")
    parser.add_argument("--curves", type=Path, default=DEFAULT_OUTPUT / "training")
    parser.add_argument("--epochs", type=int, default=80)
    parser.add_argument("--seed", type=int, default=20261203)
    args = parser.parse_args()
    if not torch.cuda.is_available() or args.epochs < 1:
        raise SystemExit("GC training requires CUDA and a positive epoch count")
    if args.checkpoints.resolve() == (HERE / "checkpoints").resolve():
        raise SystemExit("frozen Stage 2 checkpoint directory")
    torch.use_deterministic_algorithms(True)
    args.checkpoints.mkdir(parents=True, exist_ok=True)
    args.curves.mkdir(parents=True, exist_ok=True)
    device = torch.device("cuda")
    models = [train_variant(args, device, f"gc_gru_{scope}", scope) for scope in SCOPES]
    models.append(train_variant(args, device, "gc_gru_yolo_all", "all", yolo=True))
    models.append(train_variant(args, device, "gc_reference_tv_slots", "tv_only", fixed_slot=True))
    write_json(args.curves / "training-manifest.json", {"models": models, "gpu": torch.cuda.get_device_name()})


if __name__ == "__main__":
    main()
