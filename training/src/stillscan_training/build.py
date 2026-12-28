"""Builds the asset packs: surfaces, environments and fictional documents as plain arrays.

A pack belongs to one split. "holdout" packs use other surfaces, environments, fonts and layouts
than "train" packs, so the synthetic test set shows nothing the network has seen.
"""

import json
import random
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path

import cv2
import numpy as np

from .documents import HOLDOUT_LAYOUTS, TRAIN_LAYOUTS, Assets, draw_document, to_texture
from .fetch import RAW, load_lock
from .manifest import ROOT, require, require_directory

PACKS = ROOT / "data" / "packs"
SURFACE_SIZE = 640
DOCUMENT_SIZE = 576
ENVIRONMENT_SIZE = (2048, 1024)
SPLITS = ("train", "holdout")


def build(config: dict) -> None:
    require_directory(RAW)
    assets = load_lock()
    require({a["source"] for a in assets} | {"stillscan-synthetic"}, "train")
    for split in SPLITS:
        folder = PACKS / split
        (folder / "photos").mkdir(parents=True, exist_ok=True)
        chosen = [a for a in assets if a["split"] == split]
        surfaces = [
            a for a in chosen if a["source"] in ("polyhaven-textures", "ambientcg-materials")
        ]
        environments = [a for a in chosen if a["source"] == "polyhaven-hdris"]
        with ProcessPoolExecutor(8) as pool:
            _save(folder / "surfaces.npy", pool.map(_surface, surfaces, chunksize=8), len(surfaces))
            _save(
                folder / "environments.npy", pool.map(_environment, environments), len(environments)
            )
            _write_photos(folder, config["seed"])
            count = config["documents"][split]
            # Seeds of the two splits must never overlap.
            first = config["seed"] * 1_000_000 + (500_000 if split == "holdout" else 0)
            draw = partial(_document, split=split, fonts=_fonts(chosen), folder=folder)
            names: list[dict] = []
            results = pool.map(draw, range(first, first + count), chunksize=16)
            _save(folder / "documents.npy", _collect(results, names), count)
        (folder / "documents.json").write_text(json.dumps(names))
        sources = sorted({a["source"] for a in chosen} | {"stillscan-synthetic"})
        (folder / "pack.json").write_text(json.dumps({"sources": sources, "config": config}))
        print(f"{split}: {len(surfaces)} surfaces, {len(environments)} environments, {count} pages")


def _save(path: Path, items, count: int) -> None:
    target = None
    for index, item in enumerate(items):
        if target is None:
            target = np.lib.format.open_memmap(path, "w+", item.dtype, (count, *item.shape))
        target[index] = item
    if target is None:
        raise RuntimeError(f"nothing to write to {path}")
    target.flush()


def _collect(results, names: list[dict]):
    for texture, aspect, layout in results:
        names.append({"aspect": aspect, "layout": layout})
        yield texture


def _surface(asset: dict) -> np.ndarray:
    image = cv2.imread(str(RAW / asset["path"]), cv2.IMREAD_COLOR)
    side = min(image.shape[:2])
    image = cv2.resize(image[:side, :side], (SURFACE_SIZE,) * 2, interpolation=cv2.INTER_AREA)
    return image[:, :, ::-1].copy()


def _environment(asset: dict) -> np.ndarray:
    """Tone maps an HDRI like a phone would: exposed for the middle, highlights clipped."""
    image = cv2.imread(str(RAW / asset["path"]), cv2.IMREAD_UNCHANGED)[:, :, :3]
    image = cv2.resize(image, ENVIRONMENT_SIZE, interpolation=cv2.INTER_AREA)
    exposure = 0.25 / max(1e-6, float(np.median(image)))
    exposed = np.clip(image * exposure, 0, None)
    mapped = np.clip(exposed / (1 + exposed * 0.25), 0, 1) ** (1 / 2.2)
    return (mapped * 255).astype(np.uint8)[:, :, ::-1].copy()


def _write_photos(folder: Path, seed: int) -> None:
    """Small crops that serve as pictures inside flyers and articles."""
    rng = random.Random(seed)
    environments = np.load(folder / "environments.npy", mmap_mode="r")
    surfaces = np.load(folder / "surfaces.npy", mmap_mode="r")
    for index in range(240):
        if rng.random() < 0.75:
            x, y = rng.randint(0, 2048 - 560), rng.randint(250, 420)
            crop = environments[rng.randrange(len(environments))][y : y + 420, x : x + 560]
        else:
            crop = surfaces[rng.randrange(len(surfaces))][:420, :560]
        cv2.imwrite(str(folder / "photos" / f"{index:03d}.jpg"), crop[:, :, ::-1])


def _fonts(assets: list[dict]) -> dict[str, list[str]]:
    fonts: dict[str, list[str]] = {}
    for asset in assets:
        if asset["source"] == "google-fonts-ofl" and asset["path"].endswith(".ttf"):
            for script in asset["scripts"]:
                fonts.setdefault(script, []).append(str(RAW / asset["path"]))
    return fonts


def _document(seed: int, split: str, fonts: dict[str, list[str]], folder: Path):
    layouts = HOLDOUT_LAYOUTS if split == "holdout" else TRAIN_LAYOUTS
    photos = sorted((folder / "photos").glob("*.jpg"))
    image, aspect, name = draw_document(seed, layouts, Assets(fonts, photos))
    return to_texture(image, DOCUMENT_SIZE, DOCUMENT_SIZE), aspect, name
