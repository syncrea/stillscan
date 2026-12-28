"""Measures detectors on held-out scenes and on SmartDoc.

A predictor takes N x 3 x 256 x 256 RGB images in 0..1 and returns one Detection per image.
Corner errors are in pixels of the 256 x 256 network input, so all sets compare directly.
"""

import csv
import gzip
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from functools import partial
from pathlib import Path

import cv2
import numpy as np
import onnxruntime
import torch
from shapely.geometry import Polygon

from .decode import Detection, decode
from .manifest import require
from .render import Batch

Predictor = Callable[[np.ndarray], list[Detection]]
INPUT = 256


@dataclass(frozen=True)
class Result:
    group: str
    found: bool
    iou: float
    error: float
    visible_right: int  # corners whose "in the frame" flag is right, of 4


def polygon_iou(a: np.ndarray, b: np.ndarray) -> float:
    first, second = Polygon(a).buffer(0), Polygon(b).buffer(0)
    union = first.union(second).area
    return first.intersection(second).area / union if union > 0 else 0.0


def corner_error(found: np.ndarray, truth: np.ndarray) -> float:
    """Mean distance over the best cyclic order, since the start corner is a convention."""
    return min(
        float(np.linalg.norm(np.roll(found, shift, 0) - truth, axis=1).mean()) for shift in range(4)
    )


def torch_predictor(model: torch.nn.Module) -> Predictor:
    def predict(images: np.ndarray) -> list[Detection]:
        with torch.no_grad():
            heatmaps, page, _ = model(torch.from_numpy(images).cuda())
        heatmaps = torch.sigmoid(heatmaps.float()).cpu().numpy()
        page = torch.sigmoid(page.float()).cpu().numpy()
        return [decode(h, p[0]) for h, p in zip(heatmaps, page, strict=True)]

    return predict


def _session(path: Path) -> onnxruntime.InferenceSession:
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 8
    return onnxruntime.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


def onnx_predictor(path: Path) -> Predictor:
    session = _session(path)

    def predict(images: np.ndarray) -> list[Detection]:
        result = []
        for image in images:
            heatmaps, page = session.run(["heatmaps", "page"], {"image": image[None]})
            result.append(decode(heatmaps[0], page[0, 0]))
        return result

    return predict


def docaligner_predictor(path: Path, bgr: bool = True) -> Predictor:
    """The comparison model with its own decoding: centre of mass of the largest blob over 0.3."""
    require(["docaligner-lcnet100"], "compare")
    session = _session(path)
    name = session.get_inputs()[0].name

    def corner(heat: np.ndarray) -> tuple[float, float, float]:
        heat = cv2.resize(heat, (512, 512))
        blobs, _ = cv2.findContours(
            (heat > 0.3).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        moments = cv2.moments(max(blobs, key=cv2.contourArea)) if blobs else {"m00": 0}
        if not moments["m00"]:
            return 0.0, 0.0, 0.0
        x, y = moments["m10"] / moments["m00"], moments["m01"] / moments["m00"]
        return (x + 0.5) / 512, (y + 0.5) / 512, float(heat.max())

    def predict(images: np.ndarray) -> list[Detection]:
        result = []
        for image in images:
            outputs = session.run(None, {name: (image[::-1] if bgr else image)[None].copy()})
            heatmaps = next(o for o in outputs if o.ndim == 4)[0]
            found = np.array([corner(h) for h in heatmaps])
            result.append(Detection(found[:, :2], found[:, 2], 1.0))
        return result

    return predict


def judge(detection: Detection, truth: np.ndarray, visible: np.ndarray, group: str) -> Result:
    found = detection.found
    right = int((detection.visible == visible).sum())
    if not found:
        return Result(group, False, 0.0, float("nan"), right)
    iou = polygon_iou(detection.corners, truth)
    return Result(group, True, iou, corner_error(detection.corners, truth) * INPUT, right)


def evaluate_scenes(predict: Predictor, scenes: Iterable[Batch]) -> list[Result]:
    """Groups: "complete" pages, "cropped" pages and "empty" scenes without a page."""
    results = []
    for batch in scenes:
        detections = predict(batch.image.numpy())
        rows = zip(
            detections, batch.corners.numpy(), batch.visible.numpy(), batch.present, strict=True
        )
        for detection, corners, visible, present in rows:
            group = "empty" if not present else "complete" if visible.all() else "cropped"
            results.append(judge(detection, corners, visible, group))
    return results


def summarise(results: list[Result]) -> dict[str, dict[str, float]]:
    table = {}
    for group in sorted({r.group for r in results}):
        rows = [r for r in results if r.group == group]
        found = np.array([r.found for r in rows])
        ious = np.array([r.iou for r in rows])
        errors = np.array([r.error for r in rows if r.found])
        table[group] = {
            "count": len(rows),
            "found": round(float(found.mean()), 4),
            "iou_over_90": round(float((ious > 0.9).mean()), 4),
            "iou_over_95": round(float((ious > 0.95).mean()), 4),
            "median_iou": round(float(np.median(ious)), 4),
            "mean_error": round(float(errors.mean()), 2) if len(errors) else None,
            "median_error": round(float(np.median(errors)), 2) if len(errors) else None,
            "corner_flags_right": round(float(np.mean([r.visible_right for r in rows])) / 4, 4),
        }
    return table


@dataclass(frozen=True)
class SmartDocFrame:
    path: str
    background: str
    corners: np.ndarray


def smartdoc_frames(folder: Path, every: int = 1) -> list[SmartDocFrame]:
    """Every n-th frame, corners normalised and clockwise from the content's top left."""
    require(["smartdoc15-ch1"], "test")
    with gzip.open(folder / "metadata.csv.gz", "rt") as handle:
        rows = list(csv.DictReader(handle))[::every]
    size = np.array([1920, 1080])
    return [
        SmartDocFrame(
            str(folder / row["image_path"]),
            row["bg_name"],
            np.array(
                [[float(row[f"{c}_x"]), float(row[f"{c}_y"])] for c in ("tl", "tr", "br", "bl")]
            )
            / size,
        )
        for row in rows
    ]


def _load_small(path: str, interpolation: int = cv2.INTER_AREA) -> np.ndarray:
    image = cv2.imread(path, cv2.IMREAD_COLOR)
    if image.shape[:2] != (1080, 1920):
        raise ValueError(f"{path} is {image.shape[1]} x {image.shape[0]}, expected 1920 x 1080")
    return cv2.resize(image, (INPUT, INPUT), interpolation=interpolation)[:, :, ::-1]


def smartdoc_images(
    frames: list[SmartDocFrame], interpolation: int, batch: int = 64
) -> Iterator[np.ndarray]:
    with ProcessPoolExecutor(8) as pool:
        images = pool.map(
            partial(_load_small, interpolation=interpolation),
            [f.path for f in frames],
            chunksize=32,
        )
        block = []
        for image in images:
            block.append(image.transpose(2, 0, 1).astype(np.float32) / 255)
            if len(block) == batch:
                yield np.stack(block)
                block = []
        if block:
            yield np.stack(block)


def evaluate_smartdoc(
    predictors: dict[str, Predictor],
    frames: list[SmartDocFrame],
    interpolation: int = cv2.INTER_AREA,
) -> tuple[dict[str, list[Result]], dict[str, list[Detection]]]:
    results: dict[str, list[Result]] = {name: [] for name in predictors}
    detections: dict[str, list[Detection]] = {name: [] for name in predictors}
    start = 0
    for images in smartdoc_images(frames, interpolation):
        for name, predict in predictors.items():
            for frame, detection in zip(frames[start:], predict(images), strict=False):
                truth_visible = ((frame.corners >= 0) & (frame.corners <= 1)).all(1)
                results[name].append(
                    judge(detection, frame.corners, truth_visible, frame.background)
                )
                detections[name].append(detection)
        start += len(images)
    return results, detections


def top_edge_shift(found: np.ndarray, truth: np.ndarray) -> float:
    """How far the found top edge lies inside the page, as a share of the page's height.

    `truth` starts at the content's top left. 0 is right, 0.1 means that the top tenth is cut off.
    """
    square = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float32)
    to_page = cv2.getPerspectiveTransform(truth.astype(np.float32), square)
    on_page = cv2.perspectiveTransform(found[None].astype(np.float32), to_page)[0]
    nearest = min(
        (np.roll(on_page, shift, 0) for shift in range(4)),
        key=lambda corners: float(np.linalg.norm(corners - square, axis=1).sum()),
    )
    return float(nearest[:2, 1].mean())
