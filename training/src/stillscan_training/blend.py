"""The average of two runs' weights, as a start for the next run."""

import json
from pathlib import Path

import torch
from torch import nn

from .export import load_model
from .quantize import calibration_images


def blend(first: Path, second: Path, out: Path, share: float = 0.5, batches: int = 8) -> None:
    """`share` is that of the second run. The two must be related: one goes on from the other.

    Averages of activations do not follow from averaged weights, so they are counted again on
    training scenes.
    """
    model, _ = load_model(first)
    other, config = load_model(second)
    model.load_state_dict(mixed(model.state_dict(), other.state_dict(), share))
    model.cuda()
    for layer in model.modules():
        if isinstance(layer, nn.BatchNorm2d):
            layer.reset_running_stats()
            layer.momentum = None  # a plain mean over the batches
            layer.train()
    with torch.no_grad():
        for number in range(batches):
            model(calibration_images({**config, "seed": config["seed"] + 500 + number}))
            torch.cuda.empty_cache()
    out.mkdir(parents=True, exist_ok=True)
    source = {"first": str(first), "second": str(second), "share": share}
    (out / "blend.json").write_text(json.dumps(source, indent=2))
    weights = {name: value.cpu() for name, value in model.state_dict().items()}
    torch.save({"model": weights, "config": config}, out / "model.pt")


def mixed(first: dict, second: dict, share: float) -> dict:
    return {
        name: value.lerp(second[name], share) if value.is_floating_point() else value
        for name, value in first.items()
    }
