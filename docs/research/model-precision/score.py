"""Compares the answers of all variants with the truth and with the 16 bit model.

    python score.py <work folder> [calibrate]

With `calibrate`, on the pictures the variants were made and chosen with.

Distances are per corner, as a share of the picture's long side in percent.
"""

import json
import sys
from pathlib import Path

import numpy as np

WORK = Path(sys.argv[1])
SET = sys.argv[2] if len(sys.argv) > 2 else "report"
SCENES = [r for r in json.loads((WORK / "scenes.json").read_text()) if r["set"] == SET]
GROUPS = ["usual", "dim", "noisy", "turned", "cut off"]


def answers(name: str) -> dict:
    return {row["seed"]: row for row in json.loads((WORK / f"answers/{name}.json").read_text())}


def distances(a, b, scene) -> np.ndarray:
    """Per corner. The two may start at different corners."""
    a, b = np.array(a), np.array(b)
    turns = [np.linalg.norm(np.roll(a, n, axis=0) - b, axis=1) for n in range(4)]
    return min(turns, key=np.max) / max(scene["width"], scene["height"]) * 100


def main() -> None:
    whole = answers("fp16")
    pages = [scene for scene in SCENES if scene["group"] != "empty"]
    empty = [scene for scene in SCENES if scene["group"] == "empty"]
    random = np.random.default_rng(1)
    result = {}
    for path in sorted((WORK / "answers").glob("*.json")):
        own = answers(path.stem)
        found = [s for s in pages if "corners" in own[s["seed"]]]
        both = [s for s in found if "corners" in whole[s["seed"]]]
        row = {
            "pages": len(pages),
            "found": len(found),
            "lost": sum("corners" in whole[s["seed"]] and "corners" not in own[s["seed"]] for s in pages),
            "gained": len(found) - len(both),
            "foundByGroup": {g: sum(s["group"] == g for s in found) for g in GROUPS},
            "empty": len(empty),
            "falseFinds": sum("corners" in own[s["seed"]] for s in empty),
        }
        result[path.stem] = row
        if len(both) < 20:
            continue  # nothing to say about corners
        for key in ("corners", "refined"):
            errors = np.array([distances(own[s["seed"]][key], s["truth"], s) for s in both])
            before = np.array([distances(whole[s["seed"]][key], s["truth"], s) for s in both])
            shifts = np.array([distances(own[s["seed"]][key], whole[s["seed"]][key], s) for s in both])
            # Pages are drawn again, not corners: those of a page belong together.
            draws = random.integers(0, len(both), (2000, len(both)))
            change = [np.median(errors[d]) - np.median(before[d]) for d in draws]
            tail = [np.percentile(errors[d], 95) - np.percentile(before[d], 95) for d in draws]
            row[key] = {
                "medianError": np.median(errors),
                "p95Error": np.percentile(errors, 95),
                "pagesOver2": int((errors.max(axis=1) > 2).sum()),
                "medianShift": np.median(shifts),
                "p95Shift": np.percentile(shifts, 95),
                "worstShift": shifts.max(),
                "medianErrorChange95": np.percentile(change, [2.5, 97.5]).tolist(),
                "p95ErrorChange95": np.percentile(tail, [2.5, 97.5]).tolist(),
            }
    (WORK / f"quality-{SET}.json").write_text(json.dumps(result, indent=1))

    print("variant                found lost gained false | error med  p95  >2% | shift med  p95  worst | change of the median and p95, 95 % range | refined med p95 shift")
    for name, r in result.items():
        if "corners" not in r:
            print(f"{name:22} {r['found']:5} {r['lost']:4} {r['gained']:6} {r['falseFinds']:5} |")
            continue
        c, f = r["corners"], r["refined"]
        print(
            f"{name:22} {r['found']:5} {r['lost']:4} {r['gained']:6} {r['falseFinds']:5} |"
            f" {c['medianError']:9.3f} {c['p95Error']:5.2f} {c['pagesOver2']:3} |"
            f" {c['medianShift']:9.3f} {c['p95Shift']:5.2f} {c['worstShift']:5.1f} |"
            f" {c['medianErrorChange95'][0]:+.3f}..{c['medianErrorChange95'][1]:+.3f}"
            f" {c['p95ErrorChange95'][0]:+.2f}..{c['p95ErrorChange95'][1]:+.2f} |"
            f" {f['medianError']:.3f} {f['p95Error']:.2f} {f['medianShift']:.3f} | {r['foundByGroup']}"
        )


if __name__ == "__main__":
    main()
