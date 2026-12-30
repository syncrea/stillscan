"""The training loop. Scenes are rendered on the GPU while training runs."""

import copy
import json
import math
import os
import signal
import time
from pathlib import Path

import torch
from torch import Tensor

from .build import PACKS
from .evaluate import evaluate_scenes, summarise, torch_predictor
from .geometry import inside_frame, order_corners
from .manifest import ROOT
from .model import PageDetector
from .quantize import calibration_images, choose_bits, rounded, weighted_layers
from .render import Batch, Renderer, load_pack
from .targets import corner_heatmaps, loss


class ScenePool:
    """Rendered scenes on the GPU. New ones replace the oldest while the training draws."""

    def __init__(self, renderer: Renderer, capacity: int, render_batch: int) -> None:
        self.renderer, self.render_batch = renderer, render_batch
        self.capacity = capacity // render_batch * render_batch
        self.stores: list[Tensor] = []
        self.cursor = 0
        for _ in range(self.capacity // render_batch):
            self.refresh()

    def refresh(self) -> None:
        batch = self.renderer.batch(self.render_batch)
        fields = [
            (batch.image * 255).round().byte(), batch.corners, batch.present,
            (batch.mask * 255).round().byte(),
        ]  # fmt: skip
        if not self.stores:
            self.stores = [
                torch.empty((self.capacity, *f.shape[1:]), dtype=f.dtype, device=f.device)
                for f in fields
            ]
        for store, field in zip(self.stores, fields, strict=True):
            store[self.cursor : self.cursor + self.render_batch] = field
        self.cursor = (self.cursor + self.render_batch) % self.capacity

    def draw(self, size: int) -> Batch:
        generator, device = self.renderer.generator, self.renderer.device
        index = torch.randint(self.capacity, (size,), device=device, generator=generator)
        image, corners, present, mask = (store[index] for store in self.stores)
        image, mask = image.float() / 255, mask.float() / 255
        turn, mirror = torch.randint(8, (1,), device=device, generator=generator).item() % 4, False
        mirror = bool(torch.rand(1, device=device, generator=generator) < 0.5)
        if turn != 2 and turn % 2:  # sideways frames are rarer than upright ones
            turn = turn if torch.rand(1, device=device, generator=generator) < 0.3 else 0
        image, mask, corners = reorient(image, mask, corners, turn, mirror)
        return Batch(image, corners, inside_frame(corners) & present[:, None], present, mask)


def reorient(
    image: Tensor, mask: Tensor, corners: Tensor, turns: int, mirror: bool
) -> tuple[Tensor, Tensor, Tensor]:
    """Turns by quarter turns (counter-clockwise) and mirrors, keeping corners clockwise."""
    image, mask = torch.rot90(image, turns, (2, 3)), torch.rot90(mask, turns, (2, 3))
    for _ in range(turns % 4):
        corners = torch.stack([corners[..., 1], 1 - corners[..., 0]], -1)
    if mirror:
        image, mask = image.flip(3), mask.flip(3)
        corners = torch.stack([1 - corners[..., 0], corners[..., 1]], -1).flip(1)
    return image, mask, order_corners(corners)


CHECKPOINT = "checkpoint.pt"


def _save_atomically(state: dict, path: Path) -> None:
    """A crash while writing must not destroy the last good checkpoint."""
    part = path.with_suffix(".part")
    torch.save(state, part)
    os.replace(part, path)


def train(config: dict, run: Path, resume: bool = False) -> None:
    """Trains until `steps`, or until SIGINT or SIGTERM, which save a checkpoint first.

    `resume` goes on from that checkpoint. The scenes in memory are drawn anew then, so an
    interrupted run is equivalent to an uninterrupted one, but not identical.
    """
    run.mkdir(parents=True, exist_ok=True)
    saved_file = run / CHECKPOINT
    if saved_file.exists() and not resume:
        raise SystemExit(f"{saved_file} exists: pass --resume to go on, or choose another --run")
    checkpoint = torch.load(saved_file, map_location="cpu", weights_only=True) if resume else None
    if checkpoint and checkpoint["config"] != config:
        raise SystemExit(f"{saved_file} belongs to another configuration")
    (run / "config.json").write_text(json.dumps(config, indent=2))
    options, scene = config["training"], config["scene"]
    torch.manual_seed(config["seed"])
    torch.backends.cudnn.benchmark = True
    torch.cuda.set_per_process_memory_fraction(options["memory_share"])
    before = checkpoint["minutes"] if checkpoint else 0.0
    started = time.time()
    calibration = None
    if config.get("quantization") and not resume:
        # Before the scenes: the pack does not fit into the memory twice next to them.
        calibration = calibration_images(config)
        torch.cuda.empty_cache()
    renderer = Renderer(load_pack(PACKS / "train", "cuda"), scene, config["seed"])
    if checkpoint:
        renderer.generator.set_state(checkpoint["generator"])
    pool = ScenePool(renderer, options["pool"], options["render_batch"])
    held_out = held_out_scenes(config, 2000)

    model = PageDetector(config["model"]["width"], config["model"]["neck"]).cuda()
    if options.get("start_from"):
        # Only a checkpoint of this project: foreign weights are not allowed.
        saved = torch.load(ROOT / options["start_from"], map_location="cuda", weights_only=True)
        model.load_state_dict(saved["model"])
    model = model.to(memory_format=torch.channels_last)
    average = copy.deepcopy(model).eval().requires_grad_(False)
    decay = [p for p in model.parameters() if p.ndim > 1]
    plain = [p for p in model.parameters() if p.ndim <= 1]
    optimiser = torch.optim.AdamW(
        [{"params": decay, "weight_decay": options["weight_decay"]},
         {"params": plain, "weight_decay": 0}],
        lr=options["learning_rate"], fused=True,
    )  # fmt: skip
    # With rounding in the loop, every step computes with small weights and corrects the exact ones.
    bits: dict[str, int] = {}
    if config.get("quantization"):
        bits_file = run / "bits.json"
        if calibration is not None:
            bits = choose_bits(average, config["quantization"]["kind"], calibration)
            bits_file.write_text(json.dumps(bits, indent=1))
        bits = json.loads(bits_file.read_text())
    layers, average_layers = weighted_layers(model), weighted_layers(average)
    steps, warmup = options["steps"], options["warmup"]
    first = 1
    if checkpoint:
        model.load_state_dict(checkpoint["model"])
        average.load_state_dict(checkpoint["average"])
        optimiser.load_state_dict(checkpoint["optimiser"])
        first = checkpoint["step"] + 1
        del checkpoint
    log = (run / "log.jsonl").open("a" if resume else "w")
    stop: list[int] = []
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda number, _: stop.append(number))

    def minutes() -> float:
        return round(before + (time.time() - started) / 60, 2)

    def save_checkpoint(step: int) -> None:
        state = {
            "model": model.state_dict(),
            "average": average.state_dict(),
            "optimiser": optimiser.state_dict(),
            "generator": renderer.generator.get_state(),
            "step": step,
            "minutes": minutes(),
            "config": config,
        }
        _save_atomically(state, saved_file)

    sums: dict[str, Tensor] = {}
    owed = 0.0
    since = 0
    for step in range(first, steps + 1):
        rate = min(1.0, step / warmup) * 0.5 * (1 + math.cos(math.pi * step / steps))
        for group in optimiser.param_groups:
            group["lr"] = options["learning_rate"] * max(rate, 1e-3)
        owed += options["batch"] / options["reuse"]
        while owed >= options["render_batch"]:
            pool.refresh()
            owed -= options["render_batch"]
        batch = pool.draw(options["batch"])
        target = corner_heatmaps(
            batch.corners, batch.visible, config["model"]["heatmap"], options["sigma"]
        )
        image = batch.image.contiguous(memory_format=torch.channels_last)
        with rounded(layers, bits):
            with torch.autocast("cuda", dtype=torch.bfloat16):
                outputs = model(image)
            parts = loss(*(o.float() for o in outputs), target, batch.present, batch.mask)
            total = parts["heatmap"] + 0.5 * parts["page"] + parts["mask"]
            optimiser.zero_grad(set_to_none=True)
            total.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
        optimiser.step()
        with torch.no_grad():
            keep = min(options["ema"], (1 + step) / (10 + step))
            torch._foreach_lerp_(list(average.parameters()), list(model.parameters()), 1 - keep)
            for old, new in zip(average.buffers(), model.buffers(), strict=True):
                old.copy_(new) if not old.is_floating_point() else old.lerp_(new, 1 - keep)
            for name, value in parts.items():
                sums[name] = sums.get(name, 0) + value.detach()
        since += 1
        if step % 250 == 0:
            entry = {name: round(float(value) / since, 4) for name, value in sums.items()}
            sums, since = {}, 0
            if not all(math.isfinite(value) for value in entry.values()):
                raise FloatingPointError(f"the loss is no longer finite at step {step}: {entry}")
            _write(log, {"step": step, "minutes": minutes(), **entry})
        if step % options["evaluate_every"] == 0 or step == steps:
            with rounded(average_layers, bits):
                scores = summarise(evaluate_scenes(torch_predictor(average), held_out))
            _write(log, {"step": step, "held_out": scores})
            torch.save(
                {"model": average.state_dict(), "config": config, "step": step}, run / "model.pt"
            )
        if stop or step % options.get("checkpoint_every", 2000) == 0 or step == steps:
            save_checkpoint(step)
        if stop:
            _write(log, {"stopped": step, "minutes": minutes()})
            return
    _write(log, {"done": True, "minutes": minutes()})


def held_out_scenes(config: dict, count: int) -> list[Batch]:
    """Fixed scenes from surfaces, environments, fonts and layouts the training never sees."""
    pack = load_pack(PACKS / "holdout", "cuda")
    renderer = Renderer(pack, config["scene"], config["seed"] + 1000)
    size = 50
    return [_to_cpu(renderer.batch(size)) for _ in range(count // size)]


def _to_cpu(batch: Batch) -> Batch:
    return Batch(**{name: value.cpu() for name, value in vars(batch).items()})


def _write(log, entry: dict) -> None:
    line = json.dumps(entry)
    log.write(line + "\n")
    log.flush()
    print(line, flush=True)
