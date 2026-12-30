"""Command line: `uv run stillscan-training <command>`."""

import argparse
import tomllib
from pathlib import Path

from .manifest import ROOT


def main() -> None:
    parser = argparse.ArgumentParser(prog="stillscan-training")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("lock", help="ask the catalogues again and rewrite assets.lock.jsonl")
    commands.add_parser("fetch", help="download the assets in assets.lock.jsonl")
    commands.add_parser("fetch-evaluation", help="download SmartDoc and the comparison model")
    for name, text in (
        ("build", "draw the documents and pack the assets"),
        ("train", "train from random weights"),
        ("export", "write the ONNX files and compare them with the checkpoint"),
        ("quantize", "write the ONNX files with small weights, after `export`"),
        ("browser-cases", "write pictures and answers for browser/run.mjs"),
        ("report", "score our model and DocAligner on the test sets"),
    ):
        command = commands.add_parser(name, help=text)
        command.add_argument("--config", type=Path, default=ROOT / "configs" / "pilot.toml")
        command.add_argument("--run", type=Path, default=ROOT / "runs" / "pilot")
        if name == "train":
            command.add_argument("--resume", action="store_true", help="go on from the checkpoint")
    compared = commands.add_parser("compare", help="score ONNX files side by side, in parallel")
    compared.add_argument("models", nargs="+", help="name=path of an ONNX file")
    compared.add_argument("--config", type=Path, default=ROOT / "configs" / "pilot.toml")
    compared.add_argument("--to", type=Path, default=ROOT / "runs" / "compare.json")
    compared.add_argument("--no-docaligner", action="store_true", help="leave it out: faster")
    blended = commands.add_parser("blend", help="average the weights of two runs, to start from")
    blended.add_argument("runs", type=Path, nargs=2)
    blended.add_argument("--to", type=Path, required=True)
    blended.add_argument("--share", type=float, default=0.5, help="of the second run")
    bands = commands.add_parser(
        "band-report", help="is a bar along the top edge taken for the desk?"
    )
    bands.add_argument("models", nargs="+", help="name=path of an ONNX file")
    bands.add_argument("--config", type=Path, default=ROOT / "configs" / "pilot.toml")
    bands.add_argument("--to", type=Path, default=ROOT / "runs" / "bands", help="a folder")
    photos = commands.add_parser("check-photos", help="check a folder of labelled photos")
    photos.add_argument("folder", type=Path)
    collected = commands.add_parser(
        "import-photos", help="unpack the files of the website's collecting page"
    )
    collected.add_argument("files", type=Path, nargs="+")
    collected.add_argument("--to", type=Path, default=ROOT / "data" / "photos")
    arguments = parser.parse_args()

    if arguments.command in ("lock", "fetch", "fetch-evaluation"):
        from . import fetch

        {
            "lock": fetch.write_lock,
            "fetch": fetch.fetch,
            "fetch-evaluation": fetch.fetch_evaluation,
        }[arguments.command]()
        return
    if arguments.command == "check-photos":
        from .photos import check_folder

        raise SystemExit(check_folder(arguments.folder))
    if arguments.command == "import-photos":
        from .collected import import_files

        raise SystemExit(import_files(arguments.files, arguments.to))
    if arguments.command == "blend":
        from .blend import blend

        blend(*arguments.runs, arguments.to, arguments.share)
        return
    config = tomllib.loads(arguments.config.read_text(encoding="utf-8"))
    if arguments.command == "build":
        from .build import build

        build(config)
    elif arguments.command == "train":
        from .train import train

        train(config, arguments.run, arguments.resume)
    elif arguments.command == "compare":
        from .compare import compare

        compare(config, _paths(arguments), arguments.to, docaligner=not arguments.no_docaligner)
    elif arguments.command == "export":
        from .export import export

        export(arguments.run)
    elif arguments.command == "quantize":
        from .quantize import quantize

        quantize(arguments.run)
    elif arguments.command == "band-report":
        from .report import band_report

        band_report(config, _paths(arguments), arguments.to)
    elif arguments.command == "browser-cases":
        from .report import browser_cases

        browser_cases(config, arguments.run)
    else:
        from .report import report

        report(config, arguments.run)


def _paths(arguments: argparse.Namespace) -> dict[str, Path]:
    models = dict(entry.split("=", 1) for entry in arguments.models)
    return {name: Path(path) for name, path in models.items()}
