"""Cameras, page planes and corner labels, batched in torch.

Frame coordinates are normalised: (0, 0) is the top left and (1, 1) the bottom right of the frame,
whatever its aspect ratio. Page coordinates live on the page's plane, with the page's long side
one unit long and the origin at its centre. Corners always run clockwise as seen in the image.
"""

import math
from dataclasses import dataclass, replace

import torch
from torch import Tensor

FRAME_ASPECTS = (9 / 16, 3 / 4, 1.0, 4 / 3, 16 / 9)
FRAME_ASPECT_WEIGHTS = (0.4, 0.2, 0.05, 0.1, 0.25)
MIN_VISIBLE_SHARE = 0.06


@dataclass(frozen=True)
class Cameras:
    """`homography` maps page coordinates to normalised frame coordinates."""

    homography: Tensor  # B x 3 x 3
    intrinsics: Tensor  # B x 3 x 3, camera rays to normalised frame coordinates
    half: Tensor  # B x 2, half the page's width and height
    corners: Tensor  # B x 4 x 2 in frame coordinates, page order: tl, tr, br, bl of the content


def project(homography: Tensor, points: Tensor) -> Tensor:
    """Applies B x 3 x 3 homographies to B x N x 2 points."""
    homogeneous = torch.cat([points, torch.ones_like(points[..., :1])], -1)
    mapped = homogeneous @ homography.transpose(-1, -2)
    return mapped[..., :2] / mapped[..., 2:]


def page_corners(half: Tensor) -> Tensor:
    signs = torch.tensor([[-1, -1], [1, -1], [1, 1], [-1, 1]], device=half.device, dtype=half.dtype)
    return signs * half[:, None]


def order_corners(corners: Tensor) -> Tensor:
    """Starts the clockwise corners at the one that sits top left in the image.

    Of the four cyclic orders, this picks the one closest to an upright rectangle in normalised
    coordinates. The network cannot know which way the text runs, so the content plays no part.
    """
    signs = torch.tensor(
        [[-1, -1], [1, -1], [1, 1], [-1, 1]], device=corners.device, dtype=corners.dtype
    )
    centred = corners - corners.mean(1, keepdim=True)
    scores = torch.stack(
        [(torch.roll(centred, -shift, 1) * signs).sum((1, 2)) for shift in range(4)], 1
    )
    shift = scores.argmax(1)
    index = (torch.arange(4, device=corners.device)[None] + shift[:, None]) % 4
    return torch.gather(corners, 1, index[..., None].expand(-1, -1, 2))


def inside_frame(corners: Tensor) -> Tensor:
    """Which corners lie within the frame; only those get a peak in the target."""
    return ((corners >= 0) & (corners <= 1)).all(-1)


def _rotation(axis: Tensor, angle: Tensor) -> Tensor:
    x, y, z = axis.unbind(-1)
    zero = torch.zeros_like(x)
    k = torch.stack([zero, -z, y, z, zero, -x, -y, x, zero], -1).unflatten(-1, (3, 3))
    eye = torch.eye(3, device=axis.device)
    s, c = torch.sin(angle)[..., None, None], torch.cos(angle)[..., None, None]
    return eye + s * k + (1 - c) * (k @ k)


def visible_share(homography: Tensor, half: Tensor, steps: int = 12) -> Tensor:
    """Share of the frame that the page covers, estimated on a grid of frame points."""
    line = (torch.arange(steps, device=half.device) + 0.5) / steps
    grid = torch.stack(torch.meshgrid(line, line, indexing="xy"), -1).reshape(1, -1, 2)
    on_page = project(torch.linalg.inv(homography), grid.expand(len(half), -1, -1))
    return (on_page.abs() <= half[:, None]).all(-1).float().mean(-1)


def zoom_to_page(
    cameras: Cameras, frame: Tensor, use: Tensor, margins: Tensor
) -> tuple[Cameras, Tensor]:
    """Cuts the picture down to the page plus a margin, as the scanner does with its burst.

    `margins` (B x 4: left, top, right, bottom) are shares of the page's width or height in the
    picture. Pages outside `use` keep their picture.
    """
    low, high = cameras.corners.amin(1), cameras.corners.amax(1)
    size = high - low
    start, end = low - margins[:, :2] * size, high + margins[:, 2:] * size
    start = torch.where(use[:, None], start, 0.0)
    end = torch.where(use[:, None], end, 1.0)
    scale = 1 / (end - start)
    cut = torch.diag_embed(torch.cat([scale, torch.ones_like(scale[:, :1])], -1))
    cut[:, :2, 2] = -start * scale
    zoomed = replace(
        cameras,
        homography=cut @ cameras.homography,
        intrinsics=cut @ cameras.intrinsics,
        corners=(cameras.corners - start[:, None]) * scale[:, None],
    )
    return zoomed, frame * scale[:, 1] / scale[:, 0]


def sample_cameras(
    aspect: Tensor,
    want_cropped: Tensor,
    generator: torch.Generator,
    attempts: int = 24,
    diamond: Tensor | None = None,
) -> tuple[Cameras, Tensor]:
    """Draws one plausible phone camera per page.

    Returns the cameras and the frames' aspect ratios. Per page, several cameras are drawn and
    the first one that matches `want_cropped` wins. Pages in `diamond` are turned by about 45
    degrees.
    """
    device, b, n = aspect.device, len(aspect), attempts

    def uniform(low: float, high: float, *shape: int) -> Tensor:
        shape = shape or (b, n)
        return low + (high - low) * torch.rand(*shape, device=device, generator=generator)

    def normal(scale: float) -> Tensor:
        return scale * torch.randn(b, n, device=device, generator=generator)

    weights = torch.tensor(FRAME_ASPECT_WEIGHTS, device=device)
    choice = torch.multinomial(weights, b, replacement=True, generator=generator)
    frame = torch.tensor(FRAME_ASPECTS, device=device)[choice]
    frame_size = torch.stack([frame.clamp(max=1), (1 / frame).clamp(max=1)], -1)

    half = torch.stack([aspect.clamp(max=1), (1 / aspect).clamp(max=1)], -1) / 2
    kind = uniform(0, 1)
    quarter = torch.where(uniform(0, 1) < 0.5, 1.0, -1.0) * math.pi / 2
    spin = torch.where(kind < 0.2, uniform(-math.pi, math.pi), normal(math.radians(9)))
    spin = torch.where(kind > 0.88, quarter + normal(math.radians(8)), spin)
    if diamond is not None:
        corner = torch.where(uniform(0, 1) < 0.5, 1.0, -1.0) * math.pi / 4
        spin = torch.where(diamond[:, None], corner + normal(math.radians(6)), spin)
    direction = uniform(0, 2 * math.pi)
    tilt = normal(math.radians(24)).abs().clamp(max=math.radians(62))
    axis = torch.stack([torch.cos(direction), torch.sin(direction), torch.zeros_like(tilt)], -1)
    up = torch.tensor([0.0, 0.0, 1.0], device=device).expand(b, n, 3)
    rotation = _rotation(axis, tilt) @ _rotation(up, spin)

    focal = uniform(0.65, 1.3)
    fill = torch.where(want_cropped[:, None], uniform(0.6, 1.9), uniform(0.32, 1.05))
    # Fit the page's rotated bounding box into the frame, then scale by `fill`.
    cos, sin = torch.cos(spin).abs(), torch.sin(spin).abs()
    extent_x = 2 * (half[:, :1] * cos + half[:, 1:] * sin) / frame_size[:, :1]
    extent_y = 2 * (half[:, :1] * sin + half[:, 1:] * cos) / frame_size[:, 1:]
    distance = focal * torch.maximum(extent_x, extent_y) / fill
    spread = torch.where(want_cropped[:, None], 0.35, 0.12)
    centre = torch.stack([normal(1.0) * spread, normal(1.0) * spread], -1)
    offset = centre * frame_size[:, None] * (distance / focal)[..., None]
    translation = torch.cat([offset, distance[..., None]], -1)

    scale = focal[..., None] / frame_size[:, None]
    zero, one = torch.zeros_like(focal), torch.ones_like(focal)
    intrinsics = torch.stack(
        [scale[..., 0], zero, one / 2, zero, scale[..., 1], one / 2, zero, zero, one], -1
    ).unflatten(-1, (3, 3))
    homography = intrinsics @ torch.stack([rotation[..., 0], rotation[..., 1], translation], -1)

    flat_h, flat_half = homography.flatten(0, 1), half[:, None].expand(b, n, 2).flatten(0, 1)
    local = page_corners(flat_half)
    depth = local @ flat_h[:, 2, :2, None] + flat_h[:, 2, 2, None, None]
    corners = project(flat_h, local)
    in_front = (depth[..., 0] > 0.15 * flat_h[:, 2, 2, None]).all(-1)
    share = visible_share(flat_h, flat_half)
    all_inside = inside_frame(corners).all(-1)
    some_inside = inside_frame(corners).any(-1)
    usable = (in_front & (share > MIN_VISIBLE_SHARE) & some_inside).unflatten(0, (b, n))
    matches = usable & (all_inside.unflatten(0, (b, n)) != want_cropped[:, None])
    pick = (matches.float() * 2 + usable.float()).argmax(1)
    row = torch.arange(b, device=device)
    chosen = Cameras(
        homography=homography[row, pick],
        intrinsics=intrinsics[row, pick],
        half=half,
        corners=corners.unflatten(0, (b, n))[row, pick],
    )
    return chosen, frame
