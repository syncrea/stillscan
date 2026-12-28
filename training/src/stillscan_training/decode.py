"""Turns heatmaps into corners. This is the reference for the decoder in the browser."""

from dataclasses import dataclass

import numpy as np

CORNER_THRESHOLD = 0.3
PAGE_THRESHOLD = 0.5
REACH = 3
MIN_SIDE = 0.03


@dataclass(frozen=True)
class Detection:
    corners: np.ndarray  # 4 x 2, normalised frame coordinates, clockwise from the top left
    scores: np.ndarray  # 4, the peak of each heatmap
    page: float

    @property
    def visible(self) -> np.ndarray:
        """Corners seen in the frame. A cut-off page has a low score for its missing corners."""
        return self.scores >= CORNER_THRESHOLD

    @property
    def found(self) -> bool:
        return bool(self.page >= PAGE_THRESHOLD and self.visible.all())


def decode(heatmaps: np.ndarray, page: float = 1.0) -> Detection:
    """`heatmaps` is 4 x H x W. Each corner is the centre of mass around its highest pixel.

    A page turned by about 45 degrees has two possible top left corners, and then two maps may
    choose the same one. In that case the peaks of all maps are pooled: four distinct ones make
    the page, anything else is no detection.
    """
    heatmaps = heatmaps.astype(np.float32)
    peaks = [np.unravel_index(int(heat.argmax()), heat.shape) for heat in heatmaps]
    corners = np.array([_centre(h, *peak) for h, peak in zip(heatmaps, peaks, strict=True)])
    scores = np.array([float(h[peak]) for h, peak in zip(heatmaps, peaks, strict=True)])
    if (scores >= CORNER_THRESHOLD).all() and not is_convex(corners):
        pooled = _pooled_corners(heatmaps.max(0))
        if pooled is None:
            scores = np.zeros(4)
        else:
            corners = pooled
    return Detection(corners, scores, float(page))


def is_convex(corners: np.ndarray) -> bool:
    """Whether four distinct corners run clockwise around a convex area."""
    sides = np.roll(corners, -1, 0) - corners
    if np.linalg.norm(sides, axis=1).min() < MIN_SIDE:
        return False
    after = np.roll(sides, -1, 0)
    turns = sides[:, 0] * after[:, 1] - sides[:, 1] * after[:, 0]
    return bool((turns > 0).all())


def _centre(heat: np.ndarray, row: int, column: int) -> tuple[float, float]:
    top, left = max(0, row - REACH), max(0, column - REACH)
    window = heat[top : row + REACH + 1, left : column + REACH + 1]
    # Leave out the background's faint glow, which would pull towards the window's centre.
    window = np.clip(window - 0.1 * heat[row, column], 0, None)
    total = float(window.sum())
    ys, xs = np.mgrid[top : top + window.shape[0], left : left + window.shape[1]]
    x = float((window * xs).sum()) / total if total > 0 else float(column)
    y = float((window * ys).sum()) / total if total > 0 else float(row)
    return (x + 0.5) / heat.shape[1], (y + 0.5) / heat.shape[0]


def _pooled_corners(heat: np.ndarray) -> np.ndarray | None:
    """The four separate peaks of the combined map, clockwise from the top left."""
    left, found = heat.copy(), []
    for _ in range(5):
        row, column = np.unravel_index(int(left.argmax()), left.shape)
        if left[row, column] < CORNER_THRESHOLD:
            break
        found.append(_centre(heat, row, column))
        clear = 2 * REACH
        left[max(0, row - clear) : row + clear + 1, max(0, column - clear) : column + clear + 1] = 0
    if len(found) != 4:
        return None
    corners = np.array(found)
    centred = corners - corners.mean(0)
    corners = corners[np.argsort(np.arctan2(centred[:, 1], centred[:, 0]))]
    corners = np.roll(corners, -int(corners.sum(1).argmin()), 0)
    return corners if is_convex(corners) else None
