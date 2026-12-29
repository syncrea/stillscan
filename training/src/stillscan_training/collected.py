"""Unpacks the files of the website's page for collecting photos into labelled scene folders.

The files come from other people. Nothing in them is trusted: names are made here, and every picture
is opened before it is kept.
"""

import base64
import binascii
import io
import json
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path

from PIL import Image, UnidentifiedImageError

from .photos import LABELS, corner_problem

FORMAT = "stillscan-photos"
VERSION = 1
# Photos taken within this time after each other most likely show the same place.
SAME_SCENE_MS = 10 * 60 * 1000
MAX_SIDE = 4096
PREFIX = "data:image/jpeg;base64,"
ID = re.compile(r"[0-9a-f-]{8,40}")


class CollectedError(ValueError):
    """The file is not one of ours, or it is damaged."""


@dataclass
class Imported:
    added: int = 0
    known: int = 0
    problems: list[str] = field(default_factory=list)


class _Reader(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.pictures: dict[str, str] = {}
        self.data = ""
        self._is_data = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        name = values.get("id") or ""
        if tag == "img" and name.startswith("photo-"):
            self.pictures[name.removeprefix("photo-")] = values.get("src") or ""
        self._is_data = tag == "script" and name == "photos"

    def handle_endtag(self, tag: str) -> None:
        self._is_data = False

    def handle_data(self, data: str) -> None:
        if self._is_data:
            self.data += data


def read_file(path: Path) -> tuple[dict, dict[str, str]]:
    reader = _Reader()
    reader.feed(path.read_text(encoding="utf-8", errors="replace"))
    try:
        content = json.loads(reader.data)
    except json.JSONDecodeError as error:
        raise CollectedError(f"{path.name} holds no photos of the collecting page") from error
    if not isinstance(content, dict) or content.get("format") != FORMAT:
        raise CollectedError(f"{path.name} holds no photos of the collecting page")
    if content.get("version") != VERSION or not isinstance(content.get("photos"), list):
        raise CollectedError(f"{path.name} has an unknown version")
    return content, reader.pictures


def _open_picture(source: str) -> tuple[bytes, tuple[int, int]] | None:
    if not source.startswith(PREFIX):
        return None
    try:
        data = base64.b64decode(source.removeprefix(PREFIX), validate=True)
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as image:
            if max(image.size) > MAX_SIDE:
                return None
            image.load()
            return data, image.size
    except (binascii.Error, UnidentifiedImageError, OSError, ValueError):
        return None


def _device(content: dict) -> str:
    phone = content.get("phone")
    model = phone.get("model") if isinstance(phone, dict) else None
    return str(model or "unknown device").strip()[:80]


def import_file(path: Path, root: Path) -> Imported:
    """Adds the photos of one file that are not there yet, so a file can be read twice."""
    content, pictures = read_file(path)
    result = Imported()
    known = {p.stem: p.parent for p in root.glob("*/*.jpg")} if root.is_dir() else {}
    photos = [
        photo
        for photo in content["photos"]
        if isinstance(photo, dict)
        and ID.fullmatch(str(photo.get("id")))
        and isinstance(photo.get("takenAt"), int)
    ]
    if len(photos) < len(content["photos"]):
        result.problems.append(f"{len(content['photos']) - len(photos)} entries are damaged")
    scene: Path | None = None
    last = 0
    for photo in sorted(photos, key=lambda entry: entry["takenAt"]):
        name, taken = photo["id"], photo["takenAt"]
        if scene is None or taken - last > SAME_SCENE_MS:
            # Named after its first photo, so that it stays the same in a later file.
            scene = root / f"collected-{name}"
        last = taken
        if name in known:
            scene = known[name]
            result.known += 1
            continue
        picture = _open_picture(pictures.get(name, ""))
        if picture is None:
            result.problems.append(f"{name} has no picture that can be opened")
            continue
        data, (width, height) = picture
        corners = photo.get("corners")
        if corners is not None:
            problem = corner_problem(corners, width, height)
            if problem:
                result.problems.append(f"{name} {problem}")
                continue
        scene.mkdir(parents=True, exist_ok=True)
        (scene / f"{name}.jpg").write_bytes(data)
        labels_file = scene / LABELS
        labels = (
            json.loads(labels_file.read_text(encoding="utf-8"))
            if labels_file.exists()
            else {"version": 1, "photos": {}}
        )
        labels["photos"][f"{name}.jpg"] = {
            "width": width,
            "height": height,
            "page": corners is not None,
            "corners": corners,
            "suggested": photo.get("suggested"),
            "model": str(photo.get("model"))[:80],
            "device": _device(content),
            "collected": True,
        }
        labels_file.write_text(json.dumps(labels, indent=1), encoding="utf-8")
        known[name] = scene
        result.added += 1
    return result


def import_files(paths: list[Path], root: Path) -> int:
    """Prints what was added. Returns the exit code."""
    failed = False
    for path in paths:
        try:
            result = import_file(path, root)
        except (CollectedError, OSError) as error:
            print(f"PROBLEM {error}")
            failed = True
            continue
        print(f"{path.name}: {result.added} new photos, {result.known} already there")
        for problem in result.problems:
            print(f"PROBLEM {path.name}: {problem}")
        failed = failed or bool(result.problems)
    return 1 if failed else 0
