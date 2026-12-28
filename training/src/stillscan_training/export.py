"""Writes the ONNX files (fp32 and fp16) and checks that all three agree."""

import json
from pathlib import Path

import numpy as np
import onnx
import torch
from onnxconverter_common import float16

from .decode import decode
from .evaluate import INPUT, _session
from .model import Exported, PageDetector
from .train import held_out_scenes

OPSET = 17


def load_model(run: Path) -> tuple[PageDetector, dict]:
    saved = torch.load(run / "model.pt", map_location="cpu", weights_only=True)
    config = saved["config"]
    model = PageDetector(config["model"]["width"], config["model"]["neck"])
    model.load_state_dict(saved["model"])
    return model.eval(), config


def export(run: Path) -> None:
    model, config = load_model(run)
    full, half = run / "page-detector-256-fp32.onnx", run / "page-detector-256-fp16.onnx"
    torch.onnx.export(
        Exported(model).eval(),
        (torch.zeros(1, 3, INPUT, INPUT),),
        str(full),
        input_names=["image"],
        output_names=["heatmaps", "page"],
        opset_version=OPSET,
        dynamo=False,
    )
    onnx.checker.check_model(str(full))
    # Inputs and outputs stay fp32, so an app feeds both files the same way.
    onnx.save(float16.convert_float_to_float16(onnx.load(str(full)), keep_io_types=True), str(half))
    onnx.checker.check_model(str(half))

    images = np.concatenate([b.image.numpy() for b in held_out_scenes(config, 200)])
    with torch.no_grad():
        heatmaps, page = Exported(model)(torch.from_numpy(images))
    expected = [(h.numpy(), float(p)) for h, p in zip(heatmaps, page, strict=True)]
    summary = {}
    for path in (full, half):
        summary[path.name] = {"bytes": path.stat().st_size, **_compare(path, images, expected)}
    (run / "export.json").write_text(json.dumps(summary, indent=2))
    print(json.dumps(summary, indent=2))


def _compare(path: Path, images: np.ndarray, expected: list[tuple[np.ndarray, float]]) -> dict:
    session = _session(path)
    heat_gap = page_gap = corner_gap = 0.0
    flips = 0
    for image, (heatmaps, page) in zip(images, expected, strict=True):
        got, got_page = session.run(["heatmaps", "page"], {"image": image[None]})
        heat_gap = max(heat_gap, float(np.abs(got[0] - heatmaps).max()))
        page_gap = max(page_gap, abs(float(got_page[0, 0]) - page))
        ours, theirs = decode(heatmaps, page), decode(got[0], float(got_page[0, 0]))
        flips += ours.found != theirs.found
        if ours.found and theirs.found:
            gap = np.linalg.norm(ours.corners - theirs.corners, axis=1).max() * INPUT
            corner_gap = max(corner_gap, float(gap))
    return {
        "scenes": len(images),
        "largest_heatmap_difference": round(heat_gap, 6),
        "largest_page_difference": round(page_gap, 6),
        "largest_corner_shift_px": round(corner_gap, 4),
        "changed_decisions": flips,
    }
