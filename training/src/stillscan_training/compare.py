"""Scores several ONNX files side by side, on all processors: `stillscan-training compare`.

Next to the sets of `report` it has two that answer questions about dark desks:

- "photo_black" and "photo_sheet" are SmartDoc's real photographs with everything around the page
  darkened, or only a sheet around it. The page, its edge, the light and the camera stay real.
- "steady" shakes a picture slightly, like a hand does, and asks whether the outline stays.
"""

import json
import multiprocessing
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import onnxruntime

from .decode import decode
from .evaluate import INPUT, SmartDocFrame, _load_small, judge, smartdoc_frames
from .fetch import DOCALIGNER, RAW
from .manifest import ROOT

CACHE = ROOT / "data" / "cache"
FRAMES = RAW / "smartdoc15-ch1" / "frames"
WORKERS = 20
CHUNK = 64
SHAKES = 8
DARKENED_EVERY = 8  # of SmartDoc's frames
STEADY = {"synthetic": 200, "stacks": 200, "black": 200, "white": 200, "black_sheet": 200}
JUMP = 0.03  # of the picture's side

_predictors: dict = {}
_arrays: dict = {}


def compare(config: dict, models: dict[str, Path], out: Path, docaligner: bool = True) -> dict:
    """@returns: per set and model the share of good pages, false alarms, jumps and so on."""
    with tempfile.TemporaryDirectory(dir=_folder(CACHE)) as scratch:
        folder = Path(scratch)
        tasks = [*_write_scenes(config, folder), *_write_photos(folder)]
        paths = {name: str(path) for name, path in models.items()}
        if docaligner:
            paths["docaligner"] = str(RAW / "docaligner-lcnet100" / Path(DOCALIGNER).name)
        with ProcessPoolExecutor(
            WORKERS, multiprocessing.get_context("spawn"), _start, (paths, str(folder))
        ) as pool:
            parts = list(pool.map(_score, tasks))
    rows: dict[str, dict[str, list]] = {}
    for (kind, name, _, _), part in zip(tasks, parts, strict=True):
        key = f"steady_{name}" if kind == "steady" else name
        for model, values in part.items():
            rows.setdefault(key, {}).setdefault(model, []).extend(values)
    table = {
        key: {model: _summary(key, values) for model, values in by_model.items()}
        for key, by_model in rows.items()
    }
    table["smartdoc_by_background"] = {
        model: {
            background: round(float(np.mean([r[1] > 0.9 for r in values if r[4] == background])), 4)
            for background in sorted({r[4] for r in values})
        }
        for model, values in rows["smartdoc"].items()
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(table, indent=2))
    out.with_suffix(".rows.json").write_text(
        json.dumps({model: [r[:3] for r in values] for model, values in rows["smartdoc"].items()})
    )
    print(as_text(table))
    return table


def as_text(table: dict) -> str:
    names = list(next(iter(table.values())))
    lines = [" " * 22 + "".join(f"{name[:13]:>14}" for name in names)]
    for key, by_model in table.items():
        if key == "smartdoc_by_background":
            for background in next(iter(by_model.values())):
                cells = "".join(f"{100 * by_model[n][background]:>13.2f}%" for n in names)
                lines.append(f"  {background:<20}{cells}")
            continue
        for measure in next(iter(by_model.values())):
            if measure != "count":
                percent = measure not in ("median_error", "p95_error")
                cells = "".join(
                    f"{100 * by_model[n][measure]:>13.2f}%"
                    if percent
                    else f"{by_model[n][measure]:>12.2f}px"
                    for n in names
                )
                lines.append(f"{key + ' ' + measure:<30.30}{cells[8:]}")
    return "\n".join(lines)


def _summary(key: str, values: list) -> dict[str, float]:
    if key.startswith("steady_"):
        return {"count": len(values), "jumps": round(float(np.mean(values)), 4)}
    present = [v for v in values if v[4] != "empty" and v[4] != "cropped"]
    empty = [v for v in values if v[4] == "empty"]
    result: dict[str, float] = {"count": len(values)}
    if present:
        errors = np.array([v[2] for v in present if v[0]] or [np.nan])
        result |= {
            "good": round(float(np.mean([v[1] > 0.9 for v in present])), 4),
            "good_95": round(float(np.mean([v[1] > 0.95 for v in present])), 4),
            "found": round(float(np.mean([v[0] for v in present])), 4),
            "too_large": round(float(np.mean([v[3] for v in present])), 4),
            "median_error": round(float(np.median(errors)), 3),
            "p95_error": round(float(np.percentile(errors, 95)), 2),
        }
    if empty:
        result["false_alarms"] = round(float(np.mean([v[0] for v in empty])), 4)
    return result


def _folder(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def _chunks(kind: str, name: str, count: int, size: int = CHUNK) -> list[tuple]:
    return [(kind, name, at, min(count, at + size)) for at in range(0, count, size)]


def _write_scenes(config: dict, folder: Path) -> list[tuple]:
    from .report import rendered_sets

    tasks = []
    for name, batches in rendered_sets(config).items():
        images = np.concatenate([(b.image.numpy() * 255).round().astype(np.uint8) for b in batches])
        np.save(folder / f"{name}.npy", images)
        np.save(folder / f"{name}-corners.npy", np.concatenate([b.corners for b in batches]))
        np.save(folder / f"{name}-visible.npy", np.concatenate([b.visible for b in batches]))
        tasks += _chunks("scenes", name, len(images))
        if name in STEADY:
            tasks += _chunks("steady", name, STEADY[name], 10)
    return tasks


def _write_photos(folder: Path) -> list[tuple]:
    """SmartDoc at the network's size, shrunk once and kept."""
    frames = smartdoc_frames(FRAMES)
    kept = CACHE / "smartdoc-256.npy"
    if not kept.exists():
        part = kept.with_suffix(".part.npy")
        target = np.lib.format.open_memmap(part, "w+", np.uint8, (len(frames), 3, INPUT, INPUT))
        with ProcessPoolExecutor(WORKERS, multiprocessing.get_context("spawn")) as pool:
            for index, image in enumerate(pool.map(_small, frames, chunksize=64)):
                target[index] = image
        target.flush()
        part.rename(kept)
    count = len(frames)
    darkened = len(range(0, count, DARKENED_EVERY))
    return [
        *_chunks("photos", "smartdoc", count),
        *_chunks("photos", "photo_black", darkened),
        *_chunks("photos", "photo_sheet", darkened),
    ]


def _small(frame: SmartDocFrame) -> np.ndarray:
    return _load_small(frame.path).transpose(2, 0, 1)


def _start(paths: dict[str, str], folder: str) -> None:
    cv2.setNumThreads(1)
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1
    options.log_severity_level = 3
    for name, path in paths.items():
        if name == "docaligner":
            from . import evaluate

            evaluate._session = lambda p: onnxruntime.InferenceSession(str(p), options)
            _predictors[name] = evaluate.docaligner_predictor(Path(path))
        else:
            _predictors[name] = _ours(onnxruntime.InferenceSession(path, options))
    _arrays["folder"] = Path(folder)


def _ours(session: onnxruntime.InferenceSession):
    def predict(images: np.ndarray) -> list:
        answers = [
            session.run(["heatmaps", "page"], {"image": image[None].astype(np.float32)})
            for image in images
        ]
        return [decode(heatmaps[0], page[0, 0]) for heatmaps, page in answers]

    return predict


def _array(name: str) -> np.ndarray:
    if name not in _arrays:
        _arrays[name] = np.load(_arrays["folder"] / f"{name}.npy", mmap_mode="r")
    return _arrays[name]


def _score(task: tuple) -> dict[str, list]:
    kind, name, start, end = task
    if kind == "steady":
        return _steady(name, start, end)
    if kind == "photos":
        images, corners, visible, groups = _photos(name, start, end)
    else:
        images = _array(name)[start:end].astype(np.float32) / 255
        corners = _array(f"{name}-corners")[start:end]
        visible = _array(f"{name}-visible")[start:end]
        groups = [
            "complete" if seen.all() else "cropped" if seen.any() else "empty" for seen in visible
        ]
    rows: dict[str, list] = {}
    for model, predict in _predictors.items():
        rows[model] = []
        everything = zip(predict(images), corners, visible, groups, strict=True)
        for detection, truth, seen, group in everything:
            result = judge(detection, truth, seen, group)
            large = result.found and _area(detection.corners) > 1.3 * _area(truth)
            rows[model].append([result.found, result.iou, result.error, bool(large), group])
    return rows


def _area(corners: np.ndarray) -> float:
    return float(cv2.contourArea(corners.astype(np.float32)))


def _photos(name: str, start: int, end: int):
    if "photo-list" not in _arrays:
        _arrays["photo-list"] = smartdoc_frames(FRAMES)
        _arrays["photo-pixels"] = np.load(CACHE / "smartdoc-256.npy", mmap_mode="r")
    every = 1 if name == "smartdoc" else DARKENED_EVERY
    indices = [i * every for i in range(start, end)]
    frames = [_arrays["photo-list"][i] for i in indices]
    images = np.stack([_arrays["photo-pixels"][i] for i in indices]).astype(np.float32) / 255
    if name != "smartdoc":
        images = np.stack([
            _darken(image, frame.corners, np.random.default_rng(index), name == "photo_sheet")
            for image, frame, index in zip(images, frames, indices, strict=True)
        ])  # fmt: skip
    corners = np.stack([f.corners for f in frames])
    visible = ((corners >= 0) & (corners <= 1)).all(2)
    return images, corners, visible, [f.background for f in frames]


def _darken(
    image: np.ndarray, corners: np.ndarray, rng: np.random.Generator, sheet: bool
) -> np.ndarray:
    """Turns the surroundings of the page nearly black, or only a sheet that is 1.3 to 2.2 times
    as wide and high as the page."""
    around = np.ones((INPUT, INPUT), np.float32)
    if sheet:
        margin = rng.uniform(0.15, 0.6, 4)
        square = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float32)
        to_photo = cv2.getPerspectiveTransform(square, corners.astype(np.float32))
        low, high = -margin[:2], 1 + margin[2:]
        outer = np.array(
            [[low[0], low[1]], [high[0], low[1]], [high[0], high[1]], [low[0], high[1]]], np.float32
        )
        around = _filled(cv2.perspectiveTransform(outer[None], to_photo)[0])
    cover = around * (1 - _filled(corners))
    dark = image * rng.uniform(0.02, 0.12) + rng.uniform(0, 0.03)
    dark = dark + rng.normal(0, 0.008, image.shape)
    return np.clip(image * (1 - cover) + dark * cover, 0, 1).astype(np.float32)


def _filled(corners: np.ndarray) -> np.ndarray:
    finer = 4
    canvas = np.zeros((INPUT * finer,) * 2, np.uint8)
    points = np.round(corners * INPUT * finer * 16).astype(np.int32)
    cv2.fillConvexPoly(canvas, points, 255, cv2.LINE_AA, shift=4)
    return cv2.resize(canvas, (INPUT, INPUT), interpolation=cv2.INTER_AREA) / np.float32(255)


def _steady(name: str, start: int, end: int) -> dict[str, list]:
    rows: dict[str, list] = {model: [] for model in _predictors}
    for index in range(start, end):
        if not _array(f"{name}-visible")[index].all():
            continue
        rng = np.random.default_rng(index)
        image = _array(name)[index].astype(np.float32).transpose(1, 2, 0) / 255
        shaken, ways = [], []
        for _ in range(SHAKES):
            way = cv2.getRotationMatrix2D((128, 128), rng.normal(0, 0.7), rng.normal(1, 0.01))
            way[:, 2] += rng.normal(0, 2, 2)
            moved = cv2.warpAffine(image, way, (INPUT, INPUT), borderMode=cv2.BORDER_REFLECT)
            moved = moved * rng.normal(1, 0.05) + rng.normal(0, 0.012, moved.shape)
            shaken.append(np.clip(moved, 0, 1).transpose(2, 0, 1).astype(np.float32))
            ways.append(cv2.invertAffineTransform(way))
        for model, predict in _predictors.items():
            outlines = [
                (d.corners * INPUT @ way[:, :2].T + way[:, 2]) / INPUT if d.found else None
                for d, way in zip(predict(np.stack(shaken)), ways, strict=True)
            ]
            rows[model] += [_jumped(a, b) for a, b in zip(outlines, outlines[1:], strict=False)]
    return rows


def _jumped(before: np.ndarray | None, after: np.ndarray | None) -> bool:
    if before is None or after is None:
        return (before is None) != (after is None)
    moves = [np.linalg.norm(np.roll(after, shift, 0) - before, axis=1).max() for shift in range(4)]
    return bool(min(moves) > JUMP)
