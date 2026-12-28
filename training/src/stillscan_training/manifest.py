"""The data manifest: which sources exist, their licences, and what each may be used for."""

import tomllib
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES_FILE = ROOT / "sources.toml"
REQUIRED = ("title", "origin", "licence", "licence_url", "attribution", "use", "checked")
USES = frozenset({"train", "test", "compare"})


class ManifestError(ValueError):
    """A source is missing from the manifest, incomplete, or used where it may not be."""


@dataclass(frozen=True)
class Source:
    id: str
    title: str
    origin: str
    licence: str
    licence_url: str
    attribution: str
    use: frozenset[str]
    checked: str
    note: str = ""


def load_sources(path: Path = SOURCES_FILE) -> dict[str, Source]:
    entries = tomllib.loads(path.read_text(encoding="utf-8"))
    return {source_id: _parse(source_id, entry) for source_id, entry in entries.items()}


def _parse(source_id: str, entry: dict) -> Source:
    missing = [key for key in REQUIRED if not entry.get(key)]
    if missing:
        raise ManifestError(f"source '{source_id}' lacks {', '.join(missing)} in sources.toml")
    unknown = set(entry["use"]) - USES
    if unknown:
        raise ManifestError(f"source '{source_id}' has unknown use: {', '.join(sorted(unknown))}")
    fields = {key: entry[key] for key in REQUIRED if key != "use"}
    return Source(id=source_id, use=frozenset(entry["use"]), note=entry.get("note", ""), **fields)


def require(source_ids: Iterable[str], use: str, sources: dict[str, Source] | None = None) -> None:
    """Fails unless every source has a complete entry that allows `use`."""
    known = load_sources() if sources is None else sources
    for source_id in sorted(set(source_ids)):
        if source_id not in known:
            raise ManifestError(f"source '{source_id}' has no entry in sources.toml")
        if use not in known[source_id].use:
            raise ManifestError(
                f"source '{source_id}' may not be used for '{use}', "
                f"only for {', '.join(sorted(known[source_id].use))}"
            )


def require_directory(raw: Path, sources: dict[str, Source] | None = None) -> None:
    """Fails when a folder in data/raw has no entry, so nothing slips in by hand."""
    known = load_sources() if sources is None else sources
    for entry in sorted(raw.iterdir()) if raw.exists() else []:
        if entry.name not in known:
            raise ManifestError(f"{entry} belongs to no source in sources.toml")
