"""Checks a folder of labelled photos before it is used. See docs/photo-guide.md."""

import hashlib
import json
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

LABELS = "labels.json"
IMAGES = {".jpg", ".jpeg", ".png", ".webp"}
MIN_SHORT_SIDE = 1080
MIN_COLLECTED_SHORT_SIDE = 256  # the website makes them small on purpose
MIN_AREA = 0.05
TEST_SHARE = 0.3
GPS_TAG = 0x8825
MODEL_TAG = 0x0110


@dataclass(frozen=True)
class Problem:
    where: str
    text: str


def split_of_scene(scene: str) -> str:
    """All photos of a scene land in the same split, today and after adding more scenes."""
    digest = hashlib.sha256(f"stillscan:{scene}".encode()).digest()
    return "test" if digest[0] / 256 < TEST_SHARE else "train"


def corner_problem(corners: object, width: int, height: int) -> str | None:
    """Corners must be four points, clockwise, around a sensible area. Outside is allowed."""
    if not isinstance(corners, list) or len(corners) != 4:
        return "needs exactly four corners"
    try:
        points = [(float(x), float(y)) for x, y in corners]
    except (TypeError, ValueError):
        return "has corners that are not pairs of numbers"
    turns = []
    for i in range(4):
        (ax, ay), (bx, by), (cx, cy) = points[i], points[(i + 1) % 4], points[(i + 2) % 4]
        turns.append((bx - ax) * (cy - by) - (by - ay) * (cx - bx))
    if not all(turn > 0 for turn in turns):
        return "has corners that are crossed, dented or not clockwise"
    area = sum(
        ax * by - bx * ay
        for (ax, ay), (bx, by) in zip(points, points[1:] + points[:1], strict=True)
    )
    if area / 2 < MIN_AREA * width * height:
        return "has a page that covers less than 5% of the photo"
    if not any(0 <= x <= width and 0 <= y <= height for x, y in points):
        return "shows none of the page's corners"
    return None


def check_scene(folder: Path, hashes: dict[str, str]) -> Iterator[Problem]:
    labels_file = folder / LABELS
    labels: dict = {}
    if labels_file.exists():
        try:
            labels = json.loads(labels_file.read_text(encoding="utf-8"))["photos"]
        except (json.JSONDecodeError, KeyError, TypeError):
            yield Problem(str(labels_file), "is not a label file of the labelling tool")
            return
    else:
        yield Problem(folder.name, f"has no {LABELS}; label it first")
    names = {p.name for p in folder.iterdir() if p.suffix.lower() in IMAGES}
    for name in sorted(set(labels) - names):
        yield Problem(f"{folder.name}/{name}", "is labelled, but the photo is missing")
    for name in sorted(names):
        where, path = f"{folder.name}/{name}", folder / name
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest in hashes:
            yield Problem(where, f"is the same file as {hashes[digest]}")
        hashes.setdefault(digest, where)
        try:
            with Image.open(path) as image:
                located = bool(image.getexif().get_ifd(GPS_TAG))
                width, height = ImageOps.exif_transpose(image).size
        except (UnidentifiedImageError, OSError):
            yield Problem(where, "cannot be opened")
            continue
        if located:
            yield Problem(where, "contains the place it was taken; remove the location data")
        label = labels.get(name)
        is_collected = isinstance(label, dict) and label.get("collected") is True
        smallest = MIN_COLLECTED_SHORT_SIDE if is_collected else MIN_SHORT_SIDE
        if min(width, height) < smallest:
            yield Problem(where, f"is only {width} x {height}; the short side needs {smallest}")
        if label is None:
            if labels:
                yield Problem(where, "has no label yet")
            continue
        if (label.get("width"), label.get("height")) != (width, height):
            yield Problem(where, "was labelled at another size; label it again")
        if label.get("page"):
            problem = corner_problem(label.get("corners"), width, height)
            if problem:
                yield Problem(where, problem)


def _device(path: Path) -> str:
    """From the photo itself. Collected ones have it in their label."""
    labels = path.parent / LABELS
    if labels.exists():
        try:
            label = json.loads(labels.read_text(encoding="utf-8"))["photos"][path.name]
            if label.get("device"):
                return str(label["device"])
        except (json.JSONDecodeError, KeyError, TypeError, AttributeError):
            pass
    try:
        with Image.open(path) as image:
            return str(image.getexif().get(MODEL_TAG) or "unknown device").strip()
    except (UnidentifiedImageError, OSError):
        return "unknown device"


def check_folder(root: Path) -> int:
    """Prints every problem and an overview. Returns the exit code."""
    if not root.is_dir():
        print(f"{root} is not a folder")
        return 1
    scenes = sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith("."))
    hashes: dict[str, str] = {}
    problems = [
        Problem(p.name, "lies outside a scene folder")
        for p in sorted(root.iterdir())
        if p.suffix.lower() in IMAGES
    ]
    counts: Counter[str] = Counter()
    devices: Counter[str] = Counter()
    for scene in scenes:
        problems += check_scene(scene, hashes)
        photos = [p for p in scene.iterdir() if p.suffix.lower() in IMAGES]
        counts[split_of_scene(scene.name)] += len(photos)
        devices.update(_device(p) for p in photos)
        print(f"  {scene.name}: {len(photos)} photos, {split_of_scene(scene.name)}")
    print(f"{len(scenes)} scenes, {sum(counts.values())} photos: {dict(counts)}")
    print(f"devices: {dict(devices)}")
    for problem in problems:
        print(f"PROBLEM {problem.where} {problem.text}")
    print("All good." if not problems else f"{len(problems)} problems to fix.")
    return 1 if problems or not scenes else 0
