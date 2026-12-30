"""Finds the four corners of a page in a picture.

    pip install "onnxruntime>=1.23.2" numpy pillow huggingface_hub
    python page_detector.py photo.jpg

Prepares the picture and reads the answer like the scanner this model was made for,
https://github.com/syncrea/stillscan. The scanner then moves the corners onto the paper's
edges in the full picture. That last step is not in here.
"""

import json
import sys
from pathlib import Path
from typing import NamedTuple

import numpy as np
import onnxruntime
from PIL import Image, ImageOps

REPOSITORY = "syncrea/stillscan-page-detector"
MODEL = "page-detector-256.onnx"

INPUT_SIZE = 256
LONG_SIDE = 640  # the picture is made this small first
ROOM_AROUND = 0.15  # of the long side, added on every side: the model is weak near the edge
CORNER_THRESHOLD = 0.3
PAGE_THRESHOLD = 0.5
MIN_BEND = 0.001  # height of a corner over its neighbours, as a share of the longest side


class Page(NamedTuple):
    corners: np.ndarray
    """4 x 2, x and y in pixels of the picture, clockwise from the top left one.

    "Top left" as seen in the picture. The model does not tell which way the text runs.
    """
    confidence: float
    """0 to 1: the weakest corner, or the probability of a page if that is lower."""


def load(path: str | Path | None = None) -> onnxruntime.InferenceSession:
    """Loads the model from a file, or downloads it from Hugging Face."""
    if path is None:
        from huggingface_hub import hf_hub_download

        path = hf_hub_download(REPOSITORY, MODEL)
    return onnxruntime.InferenceSession(str(path), providers=["CPUExecutionProvider"])


def find_page(session: onnxruntime.InferenceSession, picture: Image.Image) -> Page | None:
    """Returns the page, or None if there is none or the model does not see all four corners.

    Corners of a page that is cut off can lie a little outside the picture.
    Turn photos upright first, with `ImageOps.exif_transpose`.
    """
    picture = picture.convert("RGB")
    scale = min(1, LONG_SIDE / max(picture.size))
    small = picture.resize([max(1, round(side * scale)) for side in picture.size], Image.BOX)
    room = round(max(small.size) * ROOM_AROUND)
    # Continues the picture with the pixels it ends with. Black borders would look like a desk.
    padded = np.pad(np.asarray(small), ((room, room), (room, room), (0, 0)), mode="edge")
    # Stretched to a square on purpose: that is what the model was trained with.
    rows, columns = (_averaging(side, INPUT_SIZE) for side in padded.shape[:2])
    pixels = np.einsum("yr,rcx,Xc->xyX", rows, padded / 255, columns, optimize=True)
    image = pixels[None].astype(np.float32)

    heatmaps, page = session.run(["heatmaps", "page"], {"image": image})
    probability = float(page[0, 0])
    if not probability >= PAGE_THRESHOLD:
        return None
    spots = [_largest_spot(heatmap) for heatmap in heatmaps[0]]
    if any(spot is None for spot in spots):
        return None
    share = np.array([(x / heatmaps.shape[3], y / heatmaps.shape[2]) for x, y, _ in spots])
    in_small = share * (padded.shape[1], padded.shape[0]) - room
    corners = in_small * (picture.width / small.width, picture.height / small.height)
    if not _is_convex(corners):
        return None
    confidence = min(1.0, probability, *(peak for _, _, peak in spots))
    return Page(_from_top_left(corners), confidence)


def _averaging(source: int, target: int) -> np.ndarray:
    """How much of each source pixel goes into each target pixel, by the area it covers."""
    edges = np.arange(target + 1) * source / target
    starts, ends = edges[:-1, None], edges[1:, None]
    pixels = np.arange(source)
    covered = np.minimum(ends, pixels + 1) - np.maximum(starts, pixels)
    return np.clip(covered, 0, None) / (ends - starts)


def _largest_spot(heatmap: np.ndarray) -> tuple[float, float, float] | None:
    """The centre and the peak of the largest connected area above the threshold."""
    height, width = heatmap.shape
    left = {(int(y), int(x)) for y, x in np.argwhere(heatmap >= CORNER_THRESHOLD)}
    largest: list[tuple[int, int]] = []
    while left:
        area = [left.pop()]
        for y, x in area:  # grows while it is read
            around = {(y + dy, x + dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1)} & left
            left -= around
            area.extend(around)
        # Of two areas of the same size, the one that comes first in the picture.
        if (len(area), -min(area)[0], -min(area)[1]) > (
            (len(largest), -min(largest)[0], -min(largest)[1]) if largest else (0, 0, 0)
        ):
            largest = area
    if not largest:
        return None
    ys, xs = np.array(largest).T
    values = heatmap[ys, xs].astype(np.float64)
    weights = values - CORNER_THRESHOLD + 1e-6
    x = float((weights * (xs + 0.5)).sum() / weights.sum())
    y = float((weights * (ys + 0.5)).sum() / weights.sum())
    return x, y, float(values.max())


def _is_convex(corners: np.ndarray) -> bool:
    """Whether the corners run clockwise, without a dent and without three on one line."""
    before, after = np.roll(corners, 1, axis=0), np.roll(corners, -1, axis=0)
    a, b, across = corners - before, after - corners, after - before
    lengths = np.maximum(np.linalg.norm(across, axis=1), 1e-9)
    bends = (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / lengths
    return bool((bends > MIN_BEND * np.linalg.norm(b, axis=1).max()).all())


def _from_top_left(corners: np.ndarray) -> np.ndarray:
    x, y = (corners - corners.mean(axis=0)).T
    clockwise = corners[np.argsort(np.arctan2(y, x))]
    return np.roll(clockwise, -int(clockwise.sum(axis=1).argmin()), axis=0)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("usage: python page_detector.py picture [model.onnx]")
    photo = ImageOps.exif_transpose(Image.open(sys.argv[1]))
    found = find_page(load(*sys.argv[2:]), photo)
    print(
        json.dumps(
            found
            and {"corners": found.corners.round(1).tolist(), "confidence": round(found.confidence, 3)}
        )
    )
