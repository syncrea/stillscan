"""Scores stored variants of the page detector on every SmartDoc frame, with the training's own scoring code.

python -I smartdoc.py <repo>/training/src <SmartDoc frames> <models> <out.json> <variant ...>
"""

import json, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from types import ModuleType
from unittest.mock import MagicMock

SRC, FRAMES, MODELS, OUT = sys.argv[1:5]
NAMES = sys.argv[5:]
sys.path.insert(0, SRC)
# Only the PyTorch model and the renderer need torch; neither is used here.
sys.modules["torch"] = MagicMock()
sys.modules["stillscan_training.render"] = MagicMock()
import numpy as np
import cv2
import onnxruntime
from stillscan_training import evaluate as ev
from stillscan_training.decode import decode


def work(rows):
    cv2.setNumThreads(1)
    o = onnxruntime.SessionOptions()
    o.intra_op_num_threads = 1
    o.log_severity_level = 3
    sessions = {
        n: onnxruntime.InferenceSession(f"{MODELS}/{n}.onnx", o, providers=["CPUExecutionProvider"])
        for n in NAMES
    }
    out = []
    for i, f in rows:
        image = ev._load_small(f.path).transpose(2, 0, 1).astype(np.float32)[None] / 255
        visible = ((f.corners >= 0) & (f.corners <= 1)).all(1)
        row = {"i": i, "path": f.path, "bg": f.background}
        for n, s in sessions.items():
            h, p = s.run(["heatmaps", "page"], {"image": image})
            d = decode(h[0], p[0, 0])
            r = ev.judge(d, f.corners, visible, f.background)
            row[n] = {
                "found": r.found,
                "iou": r.iou,
                "error": None if np.isnan(r.error) else r.error,
                "corners": d.corners.tolist(),
                "page": d.page,
                "low": float(d.scores.min()),
            }
        out.append(row)
    return out


if __name__ == "__main__":
    frames = list(enumerate(ev.smartdoc_frames(Path(FRAMES))))
    chunks = [frames[k::96] for k in range(96)]
    with ProcessPoolExecutor(24) as pool:
        rows = sorted((r for c in pool.map(work, chunks) for r in c), key=lambda r: r["i"])
    Path(OUT).write_text(json.dumps(rows))
    print(len(rows), "frames")
