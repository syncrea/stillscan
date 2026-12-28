"""Heatmap targets and the losses."""

import torch
import torch.nn.functional as F
from torch import Tensor


def corner_heatmaps(corners: Tensor, visible: Tensor, size: int, sigma: float) -> Tensor:
    """One Gaussian per corner; corners outside the frame leave their map empty.

    Heatmap pixel i covers (i + 0.5) / size in normalised frame coordinates.
    """
    line = (torch.arange(size, device=corners.device) + 0.5) / size
    spread = 2 * (sigma / size) ** 2
    across = torch.exp(-((line - corners[..., :1]) ** 2) / spread)
    down = torch.exp(-((line - corners[..., 1:]) ** 2) / spread)
    return down[..., :, None] * across[..., None, :] * visible[..., None, None]


def loss(
    heatmaps: Tensor, page: Tensor, mask: Tensor, target: Tensor, present: Tensor, coverage: Tensor
) -> dict[str, Tensor]:
    entropy = F.binary_cross_entropy_with_logits(heatmaps, target, reduction="none")
    # Subtracting the target's own entropy makes a perfect prediction cost nothing.
    floor = F.binary_cross_entropy(target, target, reduction="none")
    # Detached: the square root's slope is infinite where prediction and target agree.
    focus = (torch.sigmoid(heatmaps) - target).abs().detach() ** 0.5
    peaks = target.amax((2, 3)).gt(0.3).sum().clamp(min=1)
    return {
        "heatmap": ((entropy - floor) * focus).sum() / peaks,
        "page": F.binary_cross_entropy_with_logits(page[:, 0], present.float()),
        "mask": F.binary_cross_entropy_with_logits(mask, coverage),
    }
