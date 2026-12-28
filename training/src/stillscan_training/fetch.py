"""Downloads openly licensed assets.

`lock` asks the catalogues once and writes assets.lock.jsonl. `fetch` downloads exactly what the
lock file lists and checks every file, so a data set can be rebuilt later from the same assets.
"""

import hashlib
import io
import json
import random
import re
import subprocess
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .manifest import ROOT, require

LOCK_FILE = ROOT / "assets.lock.jsonl"
RAW = ROOT / "data" / "raw"
AGENT = {"User-Agent": "dataset-fetch/1.0"}
HOLDOUT_SHARE = 0.15
SKIPPED_TEXTURES = {"aerial", "terrain", "collection: moon", "roofing", "bark"}
AMBIENT_KINDS = {
    "Wood": 25, "WoodFloor": 20, "Fabric": 35, "Leather": 15, "Tiles": 25, "Marble": 15,
    "Carpet": 12, "Paper": 6, "Cardboard": 4, "Plastic": 8, "Metal": 12, "Concrete": 12,
    "Terrazzo": 8, "Granite": 6, "Cork": 3, "PaintedWood": 6, "Wicker": 4, "Planks": 8,
}  # fmt: skip
# Family folder in google/fonts/ofl -> scripts it is used for.
FONTS = {
    "inter": "latin cyrillic greek", "roboto": "latin cyrillic greek",
    "opensans": "latin cyrillic greek", "notosans": "latin cyrillic greek",
    "notoserif": "latin cyrillic greek", "ptserif": "latin cyrillic",
    "ptsans": "latin cyrillic", "lora": "latin cyrillic", "merriweather": "latin cyrillic",
    "ebgaramond": "latin cyrillic greek", "crimsontext": "latin", "librebaskerville": "latin",
    "playfairdisplay": "latin cyrillic", "sourcesans3": "latin cyrillic greek",
    "sourceserif4": "latin cyrillic greek", "worksans": "latin", "karla": "latin",
    "lato": "latin", "montserrat": "latin cyrillic", "oswald": "latin cyrillic",
    "bebasneue": "latin", "anton": "latin", "spacemono": "latin", "ibmplexmono": "latin cyrillic",
    "courierprime": "latin", "robotomono": "latin cyrillic greek", "vt323": "latin",
    "caveat": "latin cyrillic", "patrickhand": "latin", "kalam": "latin",
    "dancingscript": "latin", "abrilfatface": "latin", "bitter": "latin cyrillic",
    "archivonarrow": "latin", "zillaslab": "latin", "notosansjp": "japanese",
    "notoserifjp": "japanese", "notosanssc": "chinese", "notosansdevanagari": "devanagari",
}  # fmt: skip
HOLDOUT_FONTS = {"karla", "zillaslab", "notoserif", "courierprime", "kalam", "notoserifjp"}


def _get(url: str, tries: int = 4) -> bytes:
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(
                urllib.request.Request(url, headers=AGENT), timeout=120
            ) as response:
                return response.read()
        except OSError:
            if attempt == tries - 1:
                raise
            time.sleep(2**attempt)
    raise AssertionError("unreachable")


def _json(url: str):
    return json.loads(_get(url))


def group_name(asset_id: str) -> str:
    """Variants of one material ("Wood049A", "wood_table_001") share a group and so a split."""
    return re.sub(r"[_\s]*\d+[a-zA-Z]?$", "", asset_id).lower() or asset_id.lower()


def split_of(asset_id: str, seed: int = 0, grouped: bool = False) -> str:
    key = group_name(asset_id) if grouped else asset_id
    digest = hashlib.sha256(f"{seed}:{key}".encode()).digest()
    return "holdout" if digest[0] / 256 < HOLDOUT_SHARE else "train"


def _polyhaven(kind: str) -> list[dict]:
    listing = _json(f"https://api.polyhaven.com/assets?t={kind}")
    if kind == "textures":
        ids = [k for k, v in listing.items() if not SKIPPED_TEXTURES & set(v["categories"])]
    else:
        indoor = [k for k, v in listing.items() if "indoor" in v["categories"]]
        other = [k for k, v in listing.items() if "urban" in v["categories"] and k not in indoor]
        ids = indoor + random.Random(0).sample(sorted(other), 120)

    def describe(asset_id: str) -> dict | None:
        files = _json(f"https://api.polyhaven.com/files/{asset_id}")
        colour = next((files[k] for k in files if k.lower().startswith("diff")), None)
        file = (
            files["hdri"]["2k"]["hdr"]
            if kind == "hdris"
            else (colour or {}).get("1k", {}).get("jpg")
        )
        if not file:
            return None
        source = f"polyhaven-{kind}"
        return {
            "source": source,
            "id": asset_id,
            "url": file["url"],
            "md5": file["md5"],
            "authors": sorted(listing[asset_id]["authors"]),
            "path": f"{source}/{asset_id}.{'hdr' if kind == 'hdris' else 'jpg'}",
            "split": split_of(asset_id, grouped=kind == "textures"),
        }

    with ThreadPoolExecutor(8) as pool:
        return [entry for entry in pool.map(describe, sorted(ids)) if entry]


def _ambientcg() -> list[dict]:
    result: dict[str, dict] = {}
    for kind, count in AMBIENT_KINDS.items():
        query = urllib.parse.urlencode(
            {"type": "Material", "q": kind, "sort": "Popular", "limit": 100,
             "include": "downloadData"}
        )  # fmt: skip
        found = _json(f"https://ambientcg.com/api/v2/full_json?{query}")["foundAssets"]
        names = [a["assetId"] for a in found if re.fullmatch(rf"{kind}\d+[A-Z]?", a["assetId"])]
        for asset_id in names[:count]:
            result[asset_id] = {
                "source": "ambientcg-materials",
                "id": asset_id,
                "url": f"https://ambientcg.com/get?file={asset_id}_1K-JPG.zip",
                "member": f"{asset_id}_1K-JPG_Color.jpg",
                "authors": ["ambientCG"],
                "path": f"ambientcg-materials/{asset_id}.jpg",
                "split": split_of(asset_id),
            }
    return sorted(result.values(), key=lambda entry: entry["id"])


def _fonts() -> list[dict]:
    top = _json("https://api.github.com/repos/google/fonts/git/trees/main")
    commit = _json("https://api.github.com/repos/google/fonts/commits/main")["sha"]
    ofl = next(t["sha"] for t in top["tree"] if t["path"] == "ofl")
    tree = _json(f"https://api.github.com/repos/google/fonts/git/trees/{ofl}?recursive=1")["tree"]
    paths = [t["path"] for t in tree]
    result = []
    for family, scripts in FONTS.items():
        own = [p for p in paths if p.startswith(f"{family}/")]
        if f"{family}/OFL.txt" not in own:
            raise RuntimeError(f"{family} has no OFL.txt")
        fonts = [p for p in own if p.count("/") == 1 and p.endswith(".ttf") and "Italic" not in p]
        regular = [p for p in fonts if "[" in p or p.endswith(("-Regular.ttf", "-Bold.ttf"))]
        for path in [*(regular or fonts[:1]), f"{family}/OFL.txt"]:
            quoted = urllib.parse.quote(path)
            result.append({
                "source": "google-fonts-ofl",
                "id": path,
                "url": f"https://raw.githubusercontent.com/google/fonts/{commit}/ofl/{quoted}",
                "authors": [f"see {family}/OFL.txt"],
                "scripts": scripts.split(),
                "path": f"google-fonts-ofl/{path}",
                "split": "holdout" if family in HOLDOUT_FONTS else "train",
            })  # fmt: skip
    return result


def write_lock() -> None:
    assets = [*_polyhaven("textures"), *_polyhaven("hdris"), *_ambientcg(), *_fonts()]
    require({a["source"] for a in assets}, "train")
    LOCK_FILE.write_text(_dump(assets), encoding="utf-8")
    print(f"{len(assets)} assets written to {LOCK_FILE}")


def _dump(assets: list[dict]) -> str:
    """One asset per line keeps the diff readable."""
    return "".join(json.dumps(asset, ensure_ascii=False) + "\n" for asset in assets)


def load_lock() -> list[dict]:
    return [json.loads(line) for line in LOCK_FILE.read_text(encoding="utf-8").splitlines()]


def _download(asset: dict) -> dict:
    target = RAW / asset["path"]
    if target.exists():
        data = target.read_bytes()
    else:
        data = _get(asset["url"])
        if "md5" in asset and hashlib.md5(data).hexdigest() != asset["md5"]:
            raise RuntimeError(f"{asset['id']}: the download differs from the catalogue's checksum")
        if "member" in asset:
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                data = archive.read(asset["member"])
    digest = hashlib.sha256(data).hexdigest()
    if asset.get("sha256", digest) != digest:
        raise RuntimeError(f"{asset['id']}: file differs from assets.lock.jsonl")
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    return {**asset, "sha256": digest}


def fetch() -> None:
    assets = load_lock()
    require({a["source"] for a in assets}, "train")
    with ThreadPoolExecutor(8) as pool:
        done = list(pool.map(_download, assets))
    LOCK_FILE.write_text(_dump(done), encoding="utf-8")
    print(f"{len(done)} assets present and verified in {RAW}")


SMARTDOC = "https://github.com/jchazalon/smartdoc15-ch1-dataset/releases/download/v2.0.0/"
SMARTDOC_SHA256 = "3acb8be143fc86c507d90d298097cba762e91a3abf7e2d35ccd5303e13a79eae"
DOCALIGNER = (
    "https://raw.githubusercontent.com/pow4you/DocAlignerJS/docaligner-import/models/"
    "lcnet100_h_e_bifpn_256_fp32.onnx"
)
DOCALIGNER_SHA256 = "f4117b786e3a18470f3865c93f3c2bd69d9b998edd60f385574a5c665e79594e"


def fetch_evaluation() -> None:
    """SmartDoc and DocAligner. Neither is ever read by the training."""
    require(["smartdoc15-ch1"], "test")
    require(["docaligner-lcnet100"], "compare")
    folder = RAW / "smartdoc15-ch1"
    if not (folder / "frames" / "metadata.csv.gz").exists():
        (folder / "frames").mkdir(parents=True, exist_ok=True)
        archive = folder / "frames.tar.gz"
        subprocess.run(["curl", "-sfL", "-o", archive, f"{SMARTDOC}frames.tar.gz"], check=True)
        with archive.open("rb") as handle:
            if hashlib.file_digest(handle, "sha256").hexdigest() != SMARTDOC_SHA256:
                raise RuntimeError("SmartDoc archive has the wrong checksum")
        subprocess.run(
            ["tar", "-xzf", archive, "-C", folder / "frames", "--no-same-owner"], check=True
        )
    model = RAW / "docaligner-lcnet100" / Path(DOCALIGNER).name
    if not model.exists():
        data = _get(DOCALIGNER)
        if hashlib.sha256(data).hexdigest() != DOCALIGNER_SHA256:
            raise RuntimeError("DocAligner model has the wrong checksum")
        model.parent.mkdir(parents=True, exist_ok=True)
        model.write_bytes(data)
