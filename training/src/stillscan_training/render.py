"""Composites pages into scenes on the GPU, thousands per second, with exact labels.

One table plane carries the surface, the clutter and the page, seen by one camera; environments
fill the rest. The page bends, tears and folds, hands and pens cover it, light and camera spoil it.
"""

import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor

from .geometry import (
    Cameras,
    inside_frame,
    order_corners,
    page_corners,
    project,
    sample_cameras,
    zoom_to_page,
)
from .manifest import require


@dataclass(frozen=True)
class Pack:
    surfaces: Tensor
    environments: Tensor
    documents: Tensor
    aspects: Tensor


@dataclass(frozen=True)
class Batch:
    image: Tensor  # B x 3 x S x S, RGB in 0..1
    corners: Tensor  # B x 4 x 2, normalised, clockwise from the top left
    visible: Tensor  # B x 4, corner inside the frame and page present
    present: Tensor  # B
    mask: Tensor  # B x 1 x S/4 x S/4, page coverage


def load_pack(folder: Path, device: str) -> Pack:
    sources = json.loads((folder / "pack.json").read_text())["sources"]
    require(sources, "train")

    def tensor(name: str) -> Tensor:
        array = torch.from_numpy(np.load(folder / f"{name}.npy"))
        return array.permute(0, 3, 1, 2).contiguous().to(device)

    details = json.loads((folder / "documents.json").read_text())
    return Pack(
        surfaces=tensor("surfaces"),
        environments=tensor("environments"),
        documents=tensor("documents"),
        aspects=torch.tensor([d["aspect"] for d in details], device=device),
    )


class Renderer:
    def __init__(self, pack: Pack, scene: dict, seed: int) -> None:
        self.pack = pack
        self.size = scene["size"]
        self.side = round(scene["size"] * scene["oversample"])
        self.page_free = scene["page_free"]
        self.cropped = scene["cropped"]
        self.stacked = scene.get("stacked", 0)
        self.crossed = scene.get("crossed", 0)
        self.framed = scene.get("framed", 0)
        self.banded = scene.get("banded", 0)
        # For tests: always along the content's top edge, on a desk of a similar colour.
        self.band_on_top = bool(scene.get("band_on_top", False))
        self.last_band_width: Tensor | None = None
        self.last_content_corners: Tensor | None = None
        self.close = scene.get("close", 0)
        self.diamond = scene.get("diamond", 0)
        self.dark = scene.get("dark", 0.07)
        self.dark_floor = scene.get("dark_floor", 0.09)
        self.black = scene.get("black", 0)
        self.white = scene.get("white", 0)
        self.mat = scene.get("mat", 0)
        self.spread = scene.get("spread", 0)
        self.mat_black = scene.get("mat_black", 0.7)
        self.device = pack.surfaces.device
        self.generator = torch.Generator(self.device).manual_seed(seed)

    # Random helpers. All draws come from one generator, so a seed fixes every scene.

    def _u(self, low: float, high: float, *shape: int) -> Tensor:
        return low + (high - low) * torch.rand(*shape, device=self.device, generator=self.generator)

    def _n(self, *shape: int) -> Tensor:
        return torch.randn(*shape, device=self.device, generator=self.generator)

    def _chance(self, p: float, *shape: int) -> Tensor:
        return torch.rand(*shape, device=self.device, generator=self.generator) < p

    def _index(self, bound: int, b: int) -> Tensor:
        return torch.randint(bound, (b,), device=self.device, generator=self.generator)

    @torch.no_grad()
    def batch(self, b: int) -> Batch:
        present = ~self._chance(self.page_free, b)
        page = self._index(len(self.pack.documents), b)
        # Newer kinds of scenes draw random numbers only when they are used, so that older
        # configurations still give exactly the scenes they gave before.
        cropped = self._chance(self.cropped, b)
        close = self._chance(self.close, b) if self.close else None
        cameras, frame = sample_cameras(
            self.pack.aspects[page],
            cropped if close is None else cropped & ~close,
            self.generator,
            diamond=self._chance(self.diamond, b) if self.diamond else None,
        )
        if close is not None:
            cameras, frame = zoom_to_page(cameras, frame, close, self._u(0.015, 0.1, b, 4))
        line = (torch.arange(self.side, device=self.device) + 0.5) / self.side
        v, u = torch.meshgrid(line, line, indexing="ij")
        grid = torch.stack([u, v, torch.ones_like(u)], -1)
        plane = torch.einsum("bij,hwj->bhwi", torch.linalg.inv(cameras.homography), grid)
        # `inverse_depth` is 1 / distance along the view axis; at or below 0 lies the horizon.
        inverse_depth = plane[..., 2]
        below = (inverse_depth > 1e-3).float()[:, None]
        xy = plane[..., :2] / inverse_depth.clamp(min=1e-3)[..., None]

        documents = self._textures(self.pack.documents, page)
        paper = documents.flatten(2).median(-1).values
        if self.framed:
            documents = self._printed_frame(documents, cameras.half)
        band = None
        if self.banded:
            documents, band = self._band(documents, paper)
        # Desks that are nearly black or as white as the paper. A camera that is exposed for the
        # page keeps them that way, see `_metered`.
        plain = metered = None
        if self.black or self.white:
            kind = self._u(0, 1, b)
            black = kind < self.black
            plain = black, (kind > 1 - self.white) & ~black
            metered = plain[0] | plain[1]
        image = self._background(xy, below, grid, cameras, paper, band, plain)
        image = self._clutter(image, xy, below, cameras.half, present)
        if self.mat:
            image, on_mat = self._mat(image, xy, grid, below, cameras.half, paper, present)
            metered = on_mat if metered is None else metered | on_mat

        if self.stacked:
            image = self._stack(image, xy, below, cameras.half, paper, present)

        bend = self._bend(b)
        page_xy = xy - self._displace(xy, bend)
        sdf, fold = self._page_shape(page_xy, cameras.half)
        pixel = self._pixel_size(xy)
        coverage = (0.5 - sdf / pixel).clamp(0, 1)[:, None] * below * present[:, None, None, None]
        image = self._page_shadow(image, xy, cameras.half, below, present)
        image = image * (1 - coverage) + coverage * self._page_colour(
            documents, paper, page_xy, cameras.half, bend, fold
        )

        bent = page_corners(cameras.half)
        flat = bent
        for _ in range(4):
            bent = flat + self._displace(bent[:, None], bend)[:, 0]
        self.last_content_corners = project(cameras.homography, bent)
        corners = order_corners(self.last_content_corners)

        square = (
            grid[None, ..., :2]
            * torch.stack([frame.clamp(max=1), (1 / frame).clamp(max=1)], -1)[:, None, None]
        )
        image = self._occluders(image, square, corners, frame, present)
        if self.crossed:
            image = self._crossings(image, square, corners, frame, present)
        image = self._light(image, square)
        gain = None if metered is None else self._metered(image, coverage, metered, present)
        image = self._camera(image, gain)
        return Batch(
            image=image,
            corners=corners,
            visible=inside_frame(corners) & present[:, None],
            present=present,
            mask=F.avg_pool2d(coverage, self.side // (self.size // 4)),
        )

    def _textures(self, source: Tensor, index: Tensor) -> Tensor:
        return source[index].float() / 255

    def _tile(self, textures: Tensor, uv: Tensor) -> Tensor:
        """Samples repeating textures; mirroring hides the seams."""
        folded = (uv % 2 - 1).abs() * 2 - 1
        return F.grid_sample(textures, folded, align_corners=False, padding_mode="border")

    def _texture_grid(self, texture: Tensor) -> tuple[Tensor, Tensor]:
        """Horizontal and vertical position on a page texture, 0 to 1."""
        line = (torch.arange(texture.shape[-1], device=self.device) + 0.5) / texture.shape[-1]
        y, x = torch.meshgrid(line, line, indexing="ij")
        return x, y

    def _printed_frame(self, documents: Tensor, half: Tensor) -> Tensor:
        """A line around the page's content that must not be taken for the paper's edge."""
        b = len(documents)
        x, y = self._texture_grid(documents)
        use = self._chance(self.framed, b)
        inset = self._u(0.012, 0.09, b)[:, None, None]
        across = torch.minimum(x, 1 - x) * 2 * half[:, 0, None, None]
        down = torch.minimum(y, 1 - y) * 2 * half[:, 1, None, None]
        # Distance to the frame's line; a second line inside it in every third case.
        gap = torch.minimum(across, down) - inset
        double = torch.where(self._chance(0.33, b), self._u(0.008, 0.02, b), 0.0)[:, None, None]
        gap = torch.minimum(gap.abs(), (gap - double).abs())
        line = ((self._u(0.001, 0.007, b)[:, None, None] - gap) * 400 + 0.5).clamp(0, 1)
        ink = torch.where(self._chance(0.7, b, 1), self._u(0, 0.25, b, 1), self._u(0, 0.8, b, 3))
        cover = (line * use[:, None, None])[:, None]
        return documents * (1 - cover) + cover * ink[:, :, None, None]

    def _band(self, documents: Tensor, paper: Tensor) -> tuple[Tensor, tuple[Tensor, Tensor]]:
        """A dark or coloured bar along one edge, sometimes with light text on it."""
        b = len(documents)
        x, y = self._texture_grid(documents)
        use = self._chance(self.banded, b)
        dark = self._u(0.01, 0.22, b, 1) + 0.03 * self._n(b, 3)
        colour = torch.where(self._chance(0.6, b, 1), dark, self._u(0.02, 0.6, b, 3)).clamp(0, 1)
        side = self._index(4, b)
        if self.band_on_top:
            side = torch.zeros_like(side)
        reach = torch.stack([y, 1 - y, x, 1 - x])[side]
        width = self._u(0.03, 0.22, b)
        self.last_band_width = width
        bar = (reach < width[:, None, None])[:, None]
        text = (paper[:, :, None, None] - documents).mean(1, keepdim=True).abs()
        text = text * self._chance(0.6, b)[:, None, None, None]
        printed = torch.lerp(colour[:, :, None, None], torch.ones_like(documents), text)
        return torch.where(bar & use[:, None, None, None], printed, documents), (colour, use)

    def _pixel_size(self, xy: Tensor) -> Tensor:
        """Size of one rendered pixel on the page's plane."""
        dx = (xy[:, :, 1:] - xy[:, :, :-1]).norm(dim=-1)
        return F.pad(dx, (0, 1), mode="replicate").clamp(1e-4, 0.05)

    def _surface(self, xy: Tensor, paper: Tensor) -> Tensor:
        b = len(xy)
        textures = self._textures(self.pack.surfaces, self._index(len(self.pack.surfaces), b))
        angle, scale = self._u(0, 2 * math.pi, b), torch.exp(self._u(-1.6, 0.6, b))
        turned = self._turn(xy, angle) * scale[:, None, None, None]
        colour = self._tile(textures, turned + self._u(0, 2, b, 1, 1, 2))
        # Pull towards a plain colour: from full texture to a painted or laminated table.
        plain = self._u(0.03, 1, b, 1) + 0.12 * self._n(b, 3)
        near_paper = paper + 0.05 * self._n(b, 3) + self._u(-0.12, 0.03, b, 1)
        plain = torch.where(self._chance(0.45, b, 1), near_paper, plain).clamp(0.02, 1)
        amount = torch.where(self._chance(0.4, b), self._u(0.4, 0.97, b), self._u(0, 0.2, b))
        amount = amount[:, None, None, None]
        average = colour.mean((2, 3), keepdim=True)
        flattened = plain[:, :, None, None] + (colour - average) * (1 - amount)
        return torch.lerp(colour, flattened, (amount * 1.5).clamp(max=1))

    @staticmethod
    def _turn(xy: Tensor, angle: Tensor) -> Tensor:
        c, s = torch.cos(angle)[:, None, None], torch.sin(angle)[:, None, None]
        x, y = xy.unbind(-1)
        return torch.stack([x * c - y * s, x * s + y * c], -1)

    def _environment(self, grid: Tensor, intrinsics: Tensor) -> Tensor:
        b = len(intrinsics)
        rays = torch.einsum("bij,hwj->bhwi", torch.linalg.inv(intrinsics), grid)
        zoom = self._u(0.5, 1.2, b)[:, None, None]
        x, y, z = rays[..., 0] * zoom, rays[..., 1] * zoom, rays[..., 2]
        pitch, yaw = self._u(-0.3, 1.0, b)[:, None, None], self._u(-1, 1, b)[:, None, None]
        c, s = torch.cos(pitch), torch.sin(pitch)
        y, z = y * c + z * s, z * c - y * s
        longitude = torch.atan2(x, z) / math.pi + yaw
        latitude = torch.atan2(y, torch.hypot(x, z)) / (math.pi / 2)
        where = torch.stack([(longitude + 1) % 2 - 1, latitude], -1)
        index = self._index(len(self.pack.environments), b)
        return torch.cat([
            F.grid_sample(
                self._textures(self.pack.environments, part), at, align_corners=False,
                padding_mode="border",
            )
            for part, at in zip(index.split(16), where.split(16), strict=True)
        ])  # fmt: skip

    def _background(
        self,
        xy: Tensor,
        below: Tensor,
        grid: Tensor,
        cameras: Cameras,
        paper: Tensor,
        band: tuple[Tensor, Tensor] | None,
        plain: tuple[Tensor, Tensor] | None = None,
    ) -> Tensor:
        b = len(xy)
        table = self._surface(xy, paper)
        if band is not None:
            # The desk takes on the band's colour, so that only a faint edge separates them.
            colour, use = band
            near = colour * self._u(0.5, 1.4, b, 1) + 0.03 * self._n(b, 3)
            texture = (table - table.mean((2, 3), keepdim=True)) * self._u(0.1, 0.8, b)[
                :, None, None, None
            ]  # noqa: E501
            alike = (near[:, :, None, None] + texture).clamp(0.01, 1)
            similar = use & self._chance(1.0 if self.band_on_top else 0.75, b)
            table = torch.where(similar[:, None, None, None], alike, table)
        if plain is not None:
            black, white = plain
            table = torch.where(black[:, None, None, None], self._black(table, grid), table)
            table = torch.where(white[:, None, None, None], self._white(table, paper), table)
        # A second surface behind a straight edge: the floor beside the table, a desk mat.
        angle = self._u(0, 2 * math.pi, b)
        along = self._turn(xy, angle)[..., 0] - self._u(0.1, 1.1, b)[:, None, None]
        edge = (along / self._pixel_size(xy)).clamp(0, 1)[:, None]
        edge = edge * self._chance(0.35, b)[:, None, None, None]
        table = table * (1 - edge) + self._surface(xy * 0.6, paper) * edge
        shade = torch.exp(-along.clamp(min=0) / 0.05)[:, None] * edge * 0.4
        table = table * (1 - shade)
        room = self._environment(grid, cameras.intrinsics)
        in_room = self._chance(0.3, b)[:, None, None, None].float()
        if plain is not None:
            in_room = in_room * ~(plain[0] | plain[1])[:, None, None, None]
        return torch.lerp(room, table, below * (1 - in_room))

    def _black(self, texture: Tensor, grid: Tensor) -> Tensor:
        """Nearly black material: matt, with a sheen like lacquer, or in soft folds like a couch."""
        b = len(texture)
        base = self._u(0.002, 0.07, b, 1) * (1 + 0.15 * self._n(b, 3))
        average = texture.mean((2, 3), keepdim=True)
        grain = (texture / average.clamp(min=0.05) - 1) * self._u(0, 0.8, b)[:, None, None, None]
        colour = base[:, :, None, None] * (1 + grain).clamp(min=0)
        place = grid[None, ..., :2] - 0.5
        # Folds: a few waves that bend each other, bright only along their crests.
        bent = place + 0.08 * torch.sin(
            place.flip(-1) * self._u(3, 14, b, 1, 1, 2) + self._u(0, 6.3, b, 1, 1, 2)
        )
        folds = torch.sin(
            self._turn(bent, self._u(0, 2 * math.pi, b))[..., 0] * self._u(6, 35, b)[:, None, None]
        )
        folds = ((folds + 1) / 2) ** self._u(1, 6, b)[:, None, None]
        folds = folds * (self._chance(0.35, b) * self._u(0.01, 0.12, b))[:, None, None]
        # Sheen: a window or lamp reflected in the surface, wide and soft or small and clear.
        spot = self._turn(place - self._u(-0.5, 0.5, b, 1, 1, 2), self._u(0, 2 * math.pi, b))
        sheen = torch.exp(-((spot / self._u(0.04, 0.5, b, 1, 1, 2)) ** 2).sum(-1))
        sheen = sheen * (self._chance(0.4, b) * self._u(0.02, 0.35, b))[:, None, None]
        return colour + (folds + sheen)[:, None]

    def _white(self, texture: Tensor, paper: Tensor) -> Tensor:
        """A desk or a sheet that hardly differs from the paper."""
        b = len(texture)
        colour = paper * self._u(0.88, 1.06, b, 1) + 0.015 * self._n(b, 3)
        grain = texture - texture.mean((2, 3), keepdim=True)
        return (colour[:, :, None, None] + grain * self._u(0, 0.2, b)[:, None, None, None]).clamp(
            0.02, 1
        )

    def _mat(
        self,
        image: Tensor,
        xy: Tensor,
        grid: Tensor,
        below: Tensor,
        half: Tensor,
        paper: Tensor,
        present: Tensor,
    ) -> tuple[Tensor, Tensor]:
        """A larger plain thing under the page, mostly black, that must not be taken for it: a
        sheet, a desk mat, a case or a seat, so often with round corners, a seam and a rim."""
        b = len(image)
        dark = self._chance(self.mat_black, b)
        # Without a page on it, a light sheet would be a page itself.
        use = self._chance(self.mat, b) & (present | dark)
        factor = torch.where(
            self._chance(0.5, b, 1), self._u(1.15, 1.7, b, 1), self._u(1.3, 3.2, b, 1)
        )
        size = half * factor * self._u(0.95, 1.3, b, 2)
        turn = torch.where(self._chance(0.6, b), 0.12 * self._n(b), self._u(0, 2 * math.pi, b))
        room = (size - half).clamp(min=0)
        local = self._turn(xy - (room * self._u(-0.8, 0.8, b, 2))[:, None, None], turn)
        smaller = size.min(-1).values
        radius = torch.where(self._chance(0.5, b), 0.0, self._u(0.03, 0.45, b)) * smaller
        q = local.abs() - (size - radius[:, None])[:, None, None]
        sdf = q.clamp(min=0).norm(dim=-1) + q.max(-1).values.clamp(max=0) - radius[:, None, None]
        texture = self._tile(
            self._textures(self.pack.surfaces, self._index(len(self.pack.surfaces), b)),
            local * self._u(0.5, 3, b, 1, 1, 1),
        )
        coloured = self._u(0.05, 0.9, b, 3)[:, :, None, None] + 0.15 * (texture - 0.5)
        light = torch.where(
            self._chance(0.5, b)[:, None, None, None], self._white(texture, paper), coloured
        )
        colour = torch.where(dark[:, None, None, None], self._black(texture, grid), light)
        # A seam or zip along the outline, and a rim that catches the light.
        seam = (sdf + self._u(0.01, 0.12, b)[:, None, None]).abs()
        seam = torch.exp(-((seam / self._u(0.002, 0.01, b)[:, None, None]) ** 2))
        seam = seam * (self._chance(0.35, b) * self._u(-0.06, 0.15, b))[:, None, None]
        rim = torch.exp(sdf.clamp(max=0) / self._u(0.004, 0.03, b)[:, None, None])
        rim = rim * (self._chance(0.35, b) * self._u(-0.05, 0.15, b))[:, None, None]
        colour = (colour + (seam + rim)[:, None]).clamp(min=0)
        on = use[:, None, None, None] * below
        soft = self._u(0.003, 0.03, b)[:, None, None]
        shadow = torch.sigmoid(-sdf / soft)[:, None] * self._u(0, 0.4, b)[:, None, None, None]
        image = image * (1 - shadow * on)
        cover = (0.5 - sdf / self._pixel_size(xy)).clamp(0, 1)[:, None] * on
        return image * (1 - cover) + cover * colour, use

    def _metered(self, image: Tensor, coverage: Tensor, metered: Tensor, present: Tensor) -> Tensor:
        """Exposure for the page instead of the whole picture; 0 where the usual one applies.

        Exposing for the average turns every black desk into a grey one. Phones do so too, but
        they also meter on the page, and the scanner itself does.
        """
        b = len(image)
        page = (image * coverage).sum((1, 2, 3)) / (3 * coverage.sum((1, 2, 3))).clamp(min=1)
        gain = self._u(0.4, 1.1, b) / page.clamp(min=0.05)
        gain = torch.where(present, gain, self._u(0.6, 2.5, b))
        return torch.where(metered & self._chance(0.75, b), gain, 0.0)

    def _shape(self, local: Tensor, size: Tensor) -> Tensor:
        """Signed distance to a rectangle with rounded corners, or to an ellipse."""
        b = len(local)
        smaller = size.min(-1).values
        radius = smaller * torch.where(self._chance(0.5, b), 0.03, self._u(0.05, 1, b))
        q = local.abs() - (size - radius[:, None])[:, None, None]
        outside = q.clamp(min=0).norm(dim=-1)
        return outside + q.max(-1).values.clamp(max=0) - radius[:, None, None]

    def _clutter(
        self, image: Tensor, xy: Tensor, below: Tensor, half: Tensor, present: Tensor
    ) -> Tensor:
        b = len(image)
        busy = self._chance(0.6, b) | ~present
        for slot in range(6):
            use = busy & self._chance(0.6, b)
            size = torch.exp(self._u(-3.2, -0.9, b, 2))
            sheet = self._chance(0.3, b) & present  # another, smaller document
            size = torch.where(sheet[:, None], half * self._u(0.35, 0.75, b, 1), size)
            distance, angle = self._u(0.2, 1.2, b), self._u(0, 2 * math.pi, b)
            centre = torch.stack([torch.cos(angle), torch.sin(angle)], -1) * distance[:, None]
            local = self._turn(xy - centre[:, None, None], self._u(0, 2 * math.pi, b))
            sdf = self._shape(local, size)
            colour = torch.where(
                self._chance(0.5, b, 1), self._u(0, 1, b, 3), self._u(0, 0.25, b, 1)
            )[:, :, None, None].expand_as(image)
            if slot % 2 == 0:
                textured = self._tile(
                    self._textures(self.pack.surfaces, self._index(len(self.pack.surfaces), b)),
                    local * self._u(0.5, 3, b, 1, 1, 1),
                )
                pages = self._textures(
                    self.pack.documents, self._index(len(self.pack.documents), b)
                )
                printed = F.grid_sample(
                    pages, local / size[:, None, None], align_corners=False, padding_mode="border"
                )
                colour = torch.where(sheet[:, None, None, None], printed, textured)
            else:
                use = use & ~sheet
            on = use[:, None, None, None] * below
            soft = self._u(0.01, 0.08, b)[:, None, None]
            shadow = torch.sigmoid(-(sdf - soft * 0.5) / (soft * 0.5))[:, None]
            image = image * (1 - shadow * on * self._u(0.1, 0.5, b)[:, None, None, None])
            cover = (0.5 - sdf / self._pixel_size(xy)).clamp(0, 1)[:, None] * on
            relief = 1 + 0.25 * self._u(-1, 1, b)[:, None, None] * local[..., 0] / size[:, None, :1]
            image = image * (1 - cover) + cover * (colour * relief[:, None].clamp(0.5, 1.5))
        return image

    def _stack(
        self, image: Tensor, xy: Tensor, below: Tensor, half: Tensor, paper: Tensor, present: Tensor
    ) -> Tensor:
        """Sheets of nearly the same size and colour under the page, slightly out of line."""
        b = len(image)
        stacked = self._chance(self.stacked, b) & present
        for _ in range(3):
            use = stacked & self._chance(0.7, b)
            size = half * self._u(0.94, 1.08, b, 1)
            away, turn = 0.05 * self._n(b, 1, 1, 2), 0.12 * self._n(b)
            if self.spread:
                # Sheets that lie apart, so that the page covers only a part of them.
                apart = self._chance(self.spread, b)
                away = torch.where(apart[:, None, None, None], 0.35 * self._n(b, 1, 1, 2), away)
                turn = torch.where(apart & self._chance(0.5, b), self._u(-1.6, 1.6, b), turn)
            local = self._turn(xy - away, turn)
            q = local.abs() - size[:, None, None]
            sdf = q.clamp(min=0).norm(dim=-1) + q.max(-1).values.clamp(max=0)
            pages = self._textures(self.pack.documents, self._index(len(self.pack.documents), b))
            printed = F.grid_sample(
                pages, local / size[:, None, None], align_corners=False, padding_mode="border"
            )
            blank = (paper + 0.02 * self._n(b, 3)).clamp(0, 1)[:, :, None, None]
            similar = self._chance(0.6, b)[:, None, None, None]
            colour = torch.where(similar, blank, printed) * self._u(0.85, 1, b)[:, None, None, None]
            on = use[:, None, None, None] * below
            soft = self._u(0.002, 0.015, b)[:, None, None]
            shadow = (
                torch.sigmoid(-sdf / soft)[:, None] * self._u(0.05, 0.45, b)[:, None, None, None]
            )
            image = image * (1 - shadow * on)
            cover = (0.5 - sdf / self._pixel_size(xy)).clamp(0, 1)[:, None] * on
            image = image * (1 - cover) + cover * colour
        return image

    def _bend(self, b: int) -> dict[str, Tensor]:
        """Low waves over the whole sheet plus lifted corners."""
        strength = torch.where(self._chance(0.35, b), 0.0, self._u(0, 0.014, b))
        lifted = self._chance(0.18, b, 4).float() * self._u(0.01, 0.06, b, 4)
        return {
            "frequency": self._u(0.5, 6, b, 3, 2) * torch.where(self._chance(0.5, b, 3, 2), 1, -1),
            "phase": self._u(0, 2 * math.pi, b, 3),
            "direction": self._n(b, 3, 2) * strength[:, None, None],
            "lift": lifted,
            "lift_at": self._u(-0.5, 0.5, b, 4, 2).sign() * 0.45,
            "lift_radius": self._u(0.08, 0.3, b, 4),
        }

    @staticmethod
    def _displace(points: Tensor, bend: dict[str, Tensor]) -> Tensor:
        """Moves points (B x H x W x 2) as the curl of the paper moves them in the image."""
        near = points.clamp(-0.8, 0.8)
        phase = (
            torch.einsum("bhwc,bkc->bhwk", near, bend["frequency"]) + bend["phase"][:, None, None]
        )
        moved = torch.einsum("bhwk,bkc->bhwc", torch.sin(phase), bend["direction"])
        for k in range(4):
            at = bend["lift_at"][:, k, None, None]
            gap = ((near - at) ** 2).sum(-1) / bend["lift_radius"][:, k, None, None] ** 2
            pull = torch.exp(-gap) * bend["lift"][:, k, None, None]
            moved = moved - pull[..., None] * at / 0.65
        return moved

    def _page_shape(self, xy: Tensor, half: Tensor) -> tuple[Tensor, Tensor]:
        """Distance to the paper's edge, and where a folded corner shows the back."""
        b = len(xy)
        q = xy.abs() - half[:, None, None]
        rounded = torch.where(self._chance(0.12, b), self._u(0.01, 0.05, b), 0.0)[:, None, None]
        grown = q + rounded[..., None]
        sdf = grown.clamp(min=0).norm(dim=-1) + grown.max(-1).values.clamp(max=0) - rounded
        # Torn or frayed edges: a rough wobble along the outline.
        along = xy @ torch.tensor([1.0, -1.0], device=xy.device)
        wobble = sum(
            torch.sin(
                along * self._u(10, 160, b)[:, None, None] + self._u(0, 6.3, b)[:, None, None]
            )
            for _ in range(5)
        )
        torn = torch.where(self._chance(0.15, b), self._u(0.0005, 0.004, b), 0.0)[:, None, None]
        sdf = sdf + wobble * torn
        # A dog-ear: the corner is gone, and its mirror image lies on the page.
        sign = torch.where(self._chance(0.5, b, 2), 1.0, -1.0)[:, None, None]
        inward = (half[:, None, None] - xy * sign).sum(-1) / math.sqrt(2)
        depth = torch.where(self._chance(0.14, b), self._u(0.02, 0.09, b), -1.0)[:, None, None]
        across = (
            (half[:, None, None] - xy * sign) @ torch.tensor([1.0, -1.0], device=xy.device)
        ) / math.sqrt(2)
        cut = torch.where(depth > 0, depth - inward, -1.0)
        folded = (depth > 0) & (inward > depth) & (inward + across.abs() < 2 * depth)
        return torch.maximum(sdf, cut), folded[:, None].float()

    def _page_shadow(
        self, image: Tensor, xy: Tensor, half: Tensor, below: Tensor, present: Tensor
    ) -> Tensor:
        b = len(xy)
        soft = torch.exp(self._u(-5.5, -2.8, b))[:, None, None]
        q = (xy - self._n(b, 1, 1, 2) * soft[..., None]).abs() - half[:, None, None]
        sdf = q.clamp(min=0).norm(dim=-1) + q.max(-1).values.clamp(max=0)
        strength = self._u(0, 0.65, b)[:, None, None] * present[:, None, None]
        return image * (1 - (strength * torch.sigmoid(-sdf / (soft * 0.6)))[:, None] * below)

    def _page_colour(
        self, documents: Tensor, paper: Tensor, xy: Tensor, half: Tensor,
        bend: dict[str, Tensor], fold: Tensor,
    ) -> Tensor:  # fmt: skip
        b = len(xy)
        colour = F.grid_sample(
            documents, xy / half[:, None, None], align_corners=False, padding_mode="border"
        )
        back = (paper * 0.94)[:, :, None, None]
        colour = torch.lerp(colour, back.expand_as(colour), fold)
        phase = torch.einsum("bhwc,bkc->bhwk", xy, bend["frequency"])
        waves = torch.cos(phase + bend["phase"][:, None, None]).sum(-1)
        bent = bend["direction"].norm(dim=-1).sum(-1)[:, None, None]
        shade = 1 + waves * bent * self._u(0, 3, b)[:, None, None]
        # Creases from folding a letter: a thin line, and a different tone on either side.
        for axis in range(2):
            at = self._u(-0.2, 0.2, b)[:, None, None]
            gap = xy[..., axis] - at
            creased = (self._chance(0.2, b).float() * self._u(-1, 1, b))[:, None, None]
            shade = shade + creased * (0.05 * gap.sign() - 0.15 * torch.exp(-((gap / 0.004) ** 2)))
        return colour * shade[:, None].clamp(0.4, 1.3) * self._u(0.82, 1, b)[:, None, None, None]

    def _capsule(self, square: Tensor, start: Tensor, end: Tensor, radius: Tensor) -> Tensor:
        axis = (end - start)[:, None, None]
        offset = square - start[:, None, None]
        along = ((offset * axis).sum(-1) / (axis**2).sum(-1).clamp(min=1e-6)).clamp(0, 1)
        return (offset - along[..., None] * axis).norm(dim=-1) - radius[:, None, None]

    def _occluders(
        self, image: Tensor, square: Tensor, corners: Tensor, frame: Tensor, present: Tensor
    ) -> Tensor:
        """Fingers that hold the page and pens that lie across it."""
        b = len(image)
        size = torch.stack([frame.clamp(max=1), (1 / frame).clamp(max=1)], -1)
        tones = torch.tensor(
            [[0.93, 0.76, 0.66], [0.85, 0.64, 0.5], [0.66, 0.45, 0.33], [0.4, 0.26, 0.19]],
            device=self.device,
        )
        skin = tones[self._index(4, b)] * self._u(0.85, 1.1, b, 1)
        hands = self._chance(0.22, b)
        side = self._index(4, b)
        first = corners[torch.arange(b), side]
        second = corners[torch.arange(b), (side + 1) % 4]
        where = self._u(0, 1, b, 1)
        middle = corners.mean(1)
        for _ in range(3):
            where = where + self._u(0.08, 0.2, b, 1)
            tip = torch.lerp(first, second, where % 1)
            outward = F.normalize((tip - middle) * size + 1e-4, dim=-1)
            tip = tip * size - outward * self._u(-0.01, 0.07, b, 1)
            outward = F.normalize(outward + 0.25 * self._n(b, 2), dim=-1)
            radius = self._u(0.018, 0.045, b)
            sdf = self._capsule(square, tip, tip + outward * 1.5, radius)
            image = self._paste(image, sdf, radius, skin, hands & self._chance(0.75, b), 0.35)
        start = self._u(0, 1, b, 2) * size
        turn = self._u(0, 2 * math.pi, b)
        end = start + torch.stack([torch.cos(turn), torch.sin(turn)], -1) * self._u(0.1, 0.5, b, 1)
        radius = self._u(0.003, 0.014, b)
        pen = torch.where(self._chance(0.5, b, 1), self._u(0, 0.2, b, 1), self._u(0, 1, b, 3))
        sdf = self._capsule(square, start, end, radius)
        return self._paste(image, sdf, radius, pen, self._chance(0.18, b), 0.5)

    def _crossings(
        self, image: Tensor, square: Tensor, corners: Tensor, frame: Tensor, present: Tensor
    ) -> Tensor:
        """Cables across the scene, and pens and round things on the page's edges."""
        b = len(image)
        size = torch.stack([frame.clamp(max=1), (1 / frame).clamp(max=1)], -1)
        row = torch.arange(b, device=self.device)
        for _ in range(3):
            side = self._index(4, b)
            on_edge = torch.lerp(
                corners[row, side], corners[row, (side + 1) % 4], self._u(0.1, 0.9, b, 1)
            )
            middle = on_edge * size + 0.03 * self._n(b, 2)
            turn = self._u(0, 2 * math.pi, b)
            reach = torch.stack([torch.cos(turn), torch.sin(turn)], -1)
            # Length zero makes a round thing: a fruit, a cup, a coin.
            thing = self._chance(0.3, b)
            reach = reach * torch.where(thing, 1e-3, self._u(0.03, 0.12, b))[:, None]
            radius = torch.where(thing, self._u(0.015, 0.05, b), self._u(0.005, 0.016, b))
            colour = torch.where(
                self._chance(0.5, b, 1), self._u(0, 0.8, b, 1), self._u(0, 1, b, 3)
            )
            sdf = self._capsule(square, middle - reach, middle + reach, radius)
            use = self._chance(self.crossed, b) & present
            image = self._paste(image, sdf, radius, colour, use, 0.4)
        centred = self._turn(square - corners.mean(1)[:, None, None] * size[:, None, None],
                             self._u(0, 2 * math.pi, b))  # fmt: skip
        x, y = centred.unbind(-1)
        height = self._u(0.01, 0.12, b)[:, None, None]
        pace, phase = self._u(2, 9, b)[:, None, None], self._u(0, 6.3, b)[:, None, None]
        curve = height * torch.sin(pace * x + phase) + self._u(-0.2, 0.2, b)[:, None, None]
        slope = height * pace * torch.cos(pace * x + phase)
        radius = self._u(0.002, 0.007, b)
        sdf = (y - curve).abs() / torch.sqrt(1 + slope**2) - radius[:, None, None]
        colour = torch.where(self._chance(0.7, b, 1), self._u(0, 0.15, b, 1), self._u(0, 1, b, 1))
        return self._paste(
            image, sdf, radius, colour.expand(b, 3), self._chance(self.crossed, b), 0.3
        )

    def _paste(
        self, image: Tensor, sdf: Tensor, radius: Tensor, colour: Tensor, use: Tensor, relief: float
    ) -> Tensor:
        on = use[:, None, None, None].float()
        r = radius[:, None, None]
        image = image * (1 - 0.35 * torch.exp(-(sdf.clamp(min=0) / (r * 0.5)))[:, None] * on)
        cover = (0.5 - sdf * self.side).clamp(0, 1)[:, None] * on
        shade = 1 - relief * ((sdf + r) / r).clamp(0, 1) ** 2
        return image * (1 - cover) + cover * colour[:, :, None, None] * shade[:, None]

    def _light(self, image: Tensor, square: Tensor) -> Tensor:
        b = len(image)
        centred = square - square.mean((1, 2), keepdim=True)
        angle = self._u(0, 2 * math.pi, b)
        light = 1 + self._turn(centred, angle)[..., 0] * self._u(0, 1.1, b)[:, None, None]
        # Shadows with a straight edge (window frame, person) and of the phone itself.
        for _ in range(2):
            edge = self._turn(centred, self._u(0, 2 * math.pi, b))[..., 0]
            edge = edge - self._u(-0.4, 0.4, b)[:, None, None]
            soft = torch.exp(self._u(-5.5, -1.8, b))[:, None, None]
            strength = (self._chance(0.28, b) * self._u(0.1, 0.65, b))[:, None, None]
            light = light * (1 - strength * torch.sigmoid(edge / soft))
        local = self._turn(centred - self._u(-0.35, 0.35, b, 1, 1, 2), angle)
        phone = self._shape(local, self._u(0.08, 0.35, b, 2))
        strength = (self._chance(0.2, b) * self._u(0.1, 0.5, b))[:, None, None]
        light = light * (
            1 - strength * torch.sigmoid(-phone / self._u(0.01, 0.08, b)[:, None, None])
        )
        image = image * light[:, None].clamp(min=0.05)
        glare = torch.exp(
            -((centred - self._u(-0.4, 0.4, b, 1, 1, 2)) ** 2).sum(-1)
            / self._u(0.02, 0.2, b)[:, None, None] ** 2
        )
        glare = glare * (self._chance(0.14, b) * self._u(0.2, 0.9, b))[:, None, None]
        warmth = self._n(b, 1) * torch.tensor([[0.09, 0.0, -0.11]], device=self.device)
        image = image * (1 + warmth + 0.03 * self._n(b, 3))[:, :, None, None]
        return image + glare[:, None]

    def _camera(self, image: Tensor, gain: Tensor | None = None) -> Tensor:
        b = len(image)
        # Automatic exposure aims at a medium brightness and misses it by some margin.
        dark = self._chance(self.dark, b)
        aim = torch.where(dark, self._u(self.dark_floor, 0.2, b), self._u(0.22, 0.72, b))
        exposure = aim / image.mean((1, 2, 3)).clamp(min=0.02)
        if gain is not None:
            exposure = torch.where((gain > 0) & ~dark, gain, exposure)
        exposure = exposure[:, None, None, None]
        gamma = torch.exp(self._u(-0.3, 0.3, b))[:, None, None, None]
        image = (image * exposure).clamp(1e-4, 1) ** gamma
        grey = image.mean(1, keepdim=True)
        image = torch.lerp(grey, image, self._u(0.4, 1.35, b)[:, None, None, None])
        # Browsers reduce the frame with or without averaging; the network should accept both.
        smooth = F.interpolate(image, self.size, mode="area")
        rough = F.interpolate(image, self.size, mode="nearest")
        image = torch.where(self._chance(0.3, b)[:, None, None, None], rough, smooth)
        image = self._blur(image)
        noise = torch.where(dark, self._u(0.01, 0.07, b), self._u(-0.02, 0.04, b).clamp(min=0))[
            :, None, None, None
        ]
        coarse = F.interpolate(
            self._n(b, 3, self.size // 4, self.size // 4), self.size, mode="bilinear"
        )
        image = image + noise * (self._n(*image.shape) + 0.5 * coarse)
        image = self._jpeg(image.clamp(0, 1))
        return (image.clamp(0, 1) * 255).round() / 255

    def _blur(self, image: Tensor) -> Tensor:
        """One kernel per image: out of focus, moved, both or neither."""
        b, reach = len(image), 5
        line = torch.arange(-reach, reach + 1, device=self.device, dtype=torch.float32)
        y, x = torch.meshgrid(line, line, indexing="ij")
        sigma = torch.where(self._chance(0.6, b), self._u(0.05, 0.6, b), self._u(0.6, 1.9, b))
        long = torch.where(self._chance(0.2, b), self._u(1, 3.2, b), sigma)
        long = torch.maximum(long, sigma)
        angle = self._u(0, math.pi, b)
        c, s = torch.cos(angle)[:, None, None], torch.sin(angle)[:, None, None]
        along, across = x * c + y * s, y * c - x * s
        kernel = torch.exp(
            -0.5 * ((along / long[:, None, None]) ** 2 + (across / sigma[:, None, None]) ** 2)
        )
        kernel = kernel / kernel.sum((1, 2), keepdim=True)
        padded = F.pad(image, (reach,) * 4, mode="replicate").reshape(
            1, b * 3, *(self.size + 2 * reach,) * 2
        )
        weights = kernel[:, None, None].expand(b, 3, 1, -1, -1).reshape(b * 3, 1, *kernel.shape[1:])
        return F.conv2d(padded, weights, groups=b * 3).view_as(image)

    def _jpeg(self, image: Tensor) -> Tensor:
        """Quantises 8 x 8 cosine blocks, which is what JPEG and video codecs do to a frame."""
        b, n = len(image), self.size // 8
        k = torch.arange(8, device=self.device, dtype=torch.float32)
        basis = torch.cos((2 * k[None] + 1) * k[:, None] * math.pi / 16) * 0.5
        basis[0] /= math.sqrt(2)
        blocks = image.reshape(b, 3, n, 8, n, 8).transpose(3, 4)
        spectrum = basis @ blocks @ basis.T
        step = self._u(0.002, 0.035, b).view(b, 1, 1, 1, 1, 1) * (1 + 0.6 * (k[:, None] + k[None]))
        rough = (basis.T @ ((spectrum / step).round() * step) @ basis).transpose(3, 4)
        use = self._chance(0.6, b)[:, None, None, None]
        return torch.where(use, rough.reshape(b, 3, self.size, self.size), image)
