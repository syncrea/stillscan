"""The page detector: PP-LCNet's layer plan with a small feature pyramid and two outputs.

Written from the published layer table (arXiv:2109.15099) and always started from random weights.

Input   `image`     N x 3 x 256 x 256, RGB, 0..1, the whole frame stretched to the square
Output  `heatmaps`  N x 4 x 128 x 128, 0..1, corners clockwise from the top left of the image
        `page`      N x 1, 0..1, probability that a page is in the picture
"""

import torch
import torch.nn.functional as F
from torch import Tensor, nn

# kernel, output channels, stride, squeeze-and-excite
STAGES = (
    ((3, 32, 1, False),),
    ((3, 64, 2, False), (3, 64, 1, False)),
    ((3, 128, 2, False), (3, 128, 1, False)),
    ((3, 256, 2, False), *((5, 256, 1, False),) * 5),
    ((5, 512, 2, True), (5, 512, 1, True)),
)


def _conv(inputs: int, outputs: int, kernel: int = 1, stride: int = 1, groups: int = 1):
    return nn.Sequential(
        nn.Conv2d(inputs, outputs, kernel, stride, kernel // 2, groups=groups, bias=False),
        nn.BatchNorm2d(outputs),
        nn.Hardswish(),
    )


class SqueezeExcite(nn.Module):
    def __init__(self, channels: int) -> None:
        super().__init__()
        self.weigh = nn.Sequential(
            nn.Conv2d(channels, channels // 4, 1), nn.ReLU(),
            nn.Conv2d(channels // 4, channels, 1), nn.Hardsigmoid(),
        )  # fmt: skip

    def forward(self, x: Tensor) -> Tensor:
        return x * self.weigh(x.mean((2, 3), keepdim=True))


def _separable(inputs: int, outputs: int, kernel: int = 3, stride: int = 1, squeeze=False):
    return nn.Sequential(
        _conv(inputs, inputs, kernel, stride, groups=inputs),
        SqueezeExcite(inputs) if squeeze else nn.Identity(),
        _conv(inputs, outputs),
    )


class PageDetector(nn.Module):
    def __init__(self, width: float = 1.0, neck: int = 64) -> None:
        super().__init__()

        def scaled(channels: int) -> int:
            return max(8, int(channels * width + 4) // 8 * 8)

        channels = scaled(16)
        self.stem = _conv(3, channels, 3, 2)
        self.stages, sizes = nn.ModuleList(), []
        for stage in STAGES:
            blocks = []
            for kernel, outputs, stride, squeeze in stage:
                blocks.append(_separable(channels, scaled(outputs), kernel, stride, squeeze))
                channels = scaled(outputs)
            self.stages.append(nn.Sequential(*blocks))
            sizes.append(channels)
        self.lateral = nn.ModuleList(_conv(size, neck) for size in sizes[1:])
        self.context = nn.Sequential(_separable(neck, neck, 5), _separable(neck, neck, 5))
        self.merge = nn.ModuleList(_separable(neck, neck, 5) for _ in sizes[1:-1])
        self.detail = _conv(sizes[0], neck // 2)
        self.shrink = _conv(neck, neck // 2)
        self.refine = nn.Sequential(
            _separable(neck // 2, neck // 2, 5), _separable(neck // 2, neck // 2, 5)
        )
        self.corners = nn.Conv2d(neck // 2, 4, 1)
        self.page = nn.Sequential(nn.Linear(channels, 128), nn.Hardswish(), nn.Linear(128, 1))
        self.mask = nn.Conv2d(neck, 1, 1)  # helps the training, not exported
        nn.init.constant_(self.corners.bias, -4.6)

    def forward(self, image: Tensor) -> tuple[Tensor, Tensor, Tensor]:
        """Returns logits: heatmaps, page, and the training-only page mask at a quarter size."""
        x = self.stem((image - 0.5) * 4)
        features = []
        for stage in self.stages:
            x = stage(x)
            features.append(x)
        page = self.page(x.mean((2, 3)))
        merged = self.context(self.lateral[-1](features[-1]))
        for index in range(len(self.merge) - 1, -1, -1):
            merged = F.interpolate(merged, scale_factor=2.0, mode="nearest")
            merged = self.merge[index](merged + self.lateral[index](features[index + 1]))
        fine = F.interpolate(self.shrink(merged), scale_factor=2.0, mode="nearest")
        fine = self.refine(fine + self.detail(features[0]))
        return self.corners(fine), page, self.mask(merged)


class Exported(nn.Module):
    """What ends up in the ONNX file: probabilities, without the training-only output."""

    def __init__(self, model: PageDetector) -> None:
        super().__init__()
        self.model = model

    def forward(self, image: Tensor) -> tuple[Tensor, Tensor]:
        heatmaps, page, _ = self.model(image)
        return torch.sigmoid(heatmaps), torch.sigmoid(page)
