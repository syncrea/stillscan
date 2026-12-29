import json, sys, numpy as np
from pathlib import Path

rows = json.loads(Path(sys.argv[1]).read_text())
names = [k for k in rows[0] if k not in ("i", "path", "bg")]
clip = np.array(["/".join(r["path"].split("/")[-3:-1]) for r in rows])
bg = np.array([r["bg"] for r in rows])
clips = np.unique(clip)
idx = [np.flatnonzero(clip == c) for c in clips]
rng = np.random.default_rng(1)
iou = {n: np.array([r[n]["iou"] for r in rows]) for n in names}
found = {n: np.array([r[n]["found"] for r in rows]) for n in names}
err = {
    n: np.array([r[n]["error"] if r[n]["error"] is not None else np.nan for r in rows])
    for n in names
}
C = {n: np.array([r[n]["corners"] for r in rows]) for n in names}
print(len(rows), "frames", len(clips), "clips")
base = iou["fp16"] > 0.9
for n in names:
    ok = iou[n] > 0.9
    d = ok.astype(float) - base
    per = np.array([d[i].sum() for i in idx])
    size = np.array([len(i) for i in idx])
    bs = []
    for _ in range(2000):
        s = rng.integers(0, len(idx), len(idx))
        bs.append(per[s].sum() / size[s].sum() * 100)
    both = found[n] & found["fp16"]
    sh = (
        np.min(
            [np.linalg.norm(np.roll(C[n], k, 1) - C["fp16"], axis=2).max(1) for k in range(4)],
            axis=0,
        )[both]
        * 256
    )
    print(
        f"{n:24} found {found[n].mean() * 100:.2f} >0.9 {ok.mean() * 100:.2f} >0.95 {(iou[n] > 0.95).mean() * 100:.2f} medIoU {np.median(iou[n]):.4f} medErr {np.nanmedian(err[n]):.3f}px p95 {np.nanpercentile(err[n], 95):.2f}px | vs fp16: worse {(base & ~ok).sum()} better {(~base & ok).sum()} diff {d.mean() * 100:+.2f} [{np.percentile(bs, 2.5):+.2f},{np.percentile(bs, 97.5):+.2f}] | shift px med {np.median(sh):.3f} p99 {np.percentile(sh, 99):.2f} max {sh.max():.1f}"
    )
    print(
        "    by background >0.9:",
        {str(b): round(float(ok[bg == b].mean() * 100), 2) for b in np.unique(bg)},
    )
