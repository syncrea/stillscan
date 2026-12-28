"""Scores our model and DocAligner on the same sets and draws examples."""

import json
from dataclasses import replace
from pathlib import Path

import cv2
import numpy as np

from .evaluate import (
    Predictor,
    docaligner_predictor,
    evaluate_scenes,
    evaluate_smartdoc,
    judge,
    onnx_predictor,
    smartdoc_frames,
    summarise,
)
from .fetch import DOCALIGNER, RAW
from .render import Batch
from .train import held_out_scenes

OURS, THEIRS = (30, 120, 255), (255, 160, 0)  # BGR: orange and blue


# The pilot's mix, whatever a run was trained on, so that all runs meet the same scenes. The seeds
# differ from those of the scenes that are watched during training.
TEST_SCENE = {"size": 256, "oversample": 1.5, "page_free": 0.15, "cropped": 0.22}


def rendered_sets(config: dict, share: float = 1.0) -> dict[str, list[Batch]]:
    """The rendered test sets, the same for every run. `share` takes the first part of each."""
    options = config["evaluation"]

    def drawn(seed: int, count: int, **scene: float) -> list[Batch]:
        return held_out_scenes(
            {**config, "seed": options["seed"] + seed, "scene": {**TEST_SCENE, **scene}},
            max(50, int(count * share)),
        )

    plain = drawn(5000, options["synthetic_scenes"])
    empty = drawn(6000, options["page_free_scenes"], page_free=1.0)
    whole = {"page_free": 0, "cropped": 0}
    return {
        "synthetic": plain,
        "page_free": empty,
        "stacks": drawn(7000, 1000, **whole, stacked=1.0, crossed=0.5),
        "bands": drawn(8000, 1000, **whole, banded=1.0),
        "close": drawn(9000, 1000, **whole, close=1.0),
        "diamonds": drawn(10000, 1000, **whole, diamond=1.0),
        "frames": drawn(11000, 1000, **whole, framed=1.0),
    }


def report(config: dict, run: Path) -> None:
    baseline = RAW / "docaligner-lcnet100" / Path(DOCALIGNER).name
    predictors: dict[str, Predictor] = {
        "ours": onnx_predictor(run / "page-detector-256-fp32.onnx"),
        "ours_fp16": onnx_predictor(run / "page-detector-256-fp16.onnx"),
        "docaligner_bgr": docaligner_predictor(baseline, bgr=True),
        "docaligner_rgb": docaligner_predictor(baseline, bgr=False),
    }
    options = config["evaluation"]
    sets = rendered_sets(config)
    table: dict[str, dict] = {key: {} for key in (*sets, "smartdoc")}
    for name, predict in predictors.items():
        for key, scenes in sets.items():
            table[key][name] = summarise(evaluate_scenes(predict, scenes))
        shown = {key: rows[name] for key, rows in table.items() if name in rows}
        print(name, json.dumps(shown), flush=True)
    frames = smartdoc_frames(RAW / "smartdoc15-ch1" / "frames", options["smartdoc_every"])
    results, detections = evaluate_smartdoc(predictors, frames)
    # DocAligner's own code shrinks frames without averaging, and a browser may do the same.
    rough = {name: predictors[name] for name in ("ours", "docaligner_bgr")}
    rough_results, _ = evaluate_smartdoc(rough, frames, cv2.INTER_LINEAR)
    labelled = {**results, **{f"{name}_linear": rows for name, rows in rough_results.items()}}
    for name, rows in labelled.items():
        whole = [replace(row, group="all") for row in rows]
        table["smartdoc"][name] = {**summarise(whole), **summarise(rows)}
        print(name, json.dumps(table["smartdoc"][name]), flush=True)
    (run / "report.json").write_text(json.dumps(table, indent=2))

    pictures = run / "pictures"
    pictures.mkdir(exist_ok=True)
    pair = {"ours": predictors["ours"], "docaligner": predictors["docaligner_bgr"]}
    draw_scenes(pictures, sets["synthetic"], sets["page_free"], pair)
    for key in list(sets)[2:]:
        draw_scenes(pictures, sets[key], [], pair, key)
    order = np.argsort([r.iou for r in results["ours"]])
    # One bad frame per video at most, so the picture shows different failures.
    seen, chosen = set(), []
    for index in order:
        video = str(Path(frames[index].path).parent)
        if video not in seen:
            seen.add(video)
            chosen.append(index)
    tiles = []
    for index in chosen[:24]:
        image = cv2.resize(cv2.imread(frames[index].path), (448, 252), interpolation=cv2.INTER_AREA)
        for name, colour in (("ours", OURS), ("docaligner_bgr", THEIRS)):
            _outline(image, detections[name][index], colour)
        _caption(image, f"IoU {results['ours'][index].iou:.2f} {frames[index].background[-2:]}")
        tiles.append(image)
    cv2.imwrite(str(pictures / "smartdoc-worst.jpg"), _sheet(tiles, 6))


def draw_scenes(
    folder: Path,
    scenes: list[Batch],
    empty: list[Batch],
    pair: dict[str, Predictor],
    prefix: str = "synthetic",
) -> None:
    good, bad, false_alarms = [], [], []
    for batch in [*scenes[:20], *empty[:20]]:
        images = batch.image.numpy()
        found = {name: predict(images) for name, predict in pair.items()}
        for i in range(len(images)):
            tile = (images[i].transpose(1, 2, 0)[:, :, ::-1] * 255).astype(np.uint8).copy()
            visible = batch.visible[i].numpy()
            ours = found["ours"][i]
            result = judge(ours, batch.corners[i].numpy(), visible, "")
            _outline(tile, found["docaligner"][i], THEIRS)
            _outline(tile, ours, OURS)
            _caption(tile, f"IoU {result.iou:.2f}" if batch.present[i] else f"page {ours.page:.2f}")
            if not batch.present[i]:
                if ours.found:
                    false_alarms.append(tile)
            elif visible.all():
                (good if result.iou > 0.9 else bad).append(tile)
    for name, tiles in (("good", good), ("failures", bad), ("false-alarms", false_alarms)):
        if tiles:
            cv2.imwrite(str(folder / f"{prefix}-{name}.jpg"), _sheet(tiles[:24], 8))


def _outline(image: np.ndarray, detection, colour: tuple[int, int, int]) -> None:
    if detection.found:
        size = np.array([image.shape[1], image.shape[0]])
        points = np.round(detection.corners * size * 16).astype(int)
        cv2.polylines(image, [points], True, colour, 2, cv2.LINE_AA, shift=4)


def _caption(image: np.ndarray, text: str) -> None:
    cv2.rectangle(image, (0, 0), (8 + 9 * len(text), 20), (0, 0, 0), -1)
    cv2.putText(image, text, (4, 15), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255,) * 3, 1, cv2.LINE_AA)


def _sheet(tiles: list[np.ndarray], columns: int) -> np.ndarray:
    blank = np.zeros_like(tiles[0])
    tiles = tiles + [blank] * (-len(tiles) % columns)
    return np.vstack([np.hstack(tiles[i : i + columns]) for i in range(0, len(tiles), columns)])


def browser_cases(config: dict, run: Path) -> None:
    """Writes test pictures and the Python answers for `browser/run.mjs`."""
    predict = onnx_predictor(run / "page-detector-256-fp32.onnx")
    folder = run / "browser"
    folder.mkdir(exist_ok=True)
    pictures, answers = [], []
    for key, scenes in rendered_sets(config, share=0.1).items():
        batches = scenes[:2]
        images = np.concatenate([b.image.numpy() for b in batches])
        truths = np.concatenate([b.corners.numpy() for b in batches])
        visibles = np.concatenate([b.visible.numpy() for b in batches])
        rows = zip(images, predict(images), truths, visibles, strict=True)
        for image, detection, truth, visible in rows:
            rgb = np.round(image.transpose(1, 2, 0) * 255).astype(np.uint8)
            pictures.append(np.dstack([rgb, np.full(rgb.shape[:2], 255, np.uint8)]))
            corners = detection.corners.tolist() if detection.found else None
            answers.append(
                {
                    "set": key,
                    "page": detection.page,
                    "corners": corners,
                    "truth": truth.tolist() if visible.all() else None,
                }
            )
    (folder / "cases.bin").write_bytes(np.stack(pictures).tobytes())
    (folder / "cases.json").write_text(json.dumps(answers))
    print(f"{len(answers)} cases in {folder}")
