"""Turns heatmaps into corners. This is the reference for the decoder in the browser."""

from dataclasses import dataclass

import numpy as np

CORNER_THRESHOLD = 0.3
PAGE_THRESHOLD = 0.5
REACH = 3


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
    """`heatmaps` is 4 x H x W. Each corner is the centre of mass around its highest pixel."""
    corners, scores = [], []
    for heat in heatmaps.astype(np.float32):
        height, width = heat.shape
        row, column = np.unravel_index(int(heat.argmax()), heat.shape)
        top, left = max(0, row - REACH), max(0, column - REACH)
        window = heat[top : row + REACH + 1, left : column + REACH + 1]
        # Leave out the background's faint glow, which would pull towards the window's centre.
        window = np.clip(window - 0.1 * heat[row, column], 0, None)
        total = float(window.sum())
        ys, xs = np.mgrid[top : top + window.shape[0], left : left + window.shape[1]]
        x = float((window * xs).sum()) / total if total > 0 else float(column)
        y = float((window * ys).sum()) / total if total > 0 else float(row)
        corners.append(((x + 0.5) / width, (y + 0.5) / height))
        scores.append(float(heat[row, column]))
    return Detection(np.array(corners), np.array(scores), float(page))
