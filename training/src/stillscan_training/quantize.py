"""Smaller files: weights in 8 bits, or in 4 and 8 bits mixed. Computing stays in floats.

docs/research/model-precision.md says why: small weights halve the download and cost no time. They
are turned back into floats by Cast and Mul, which ONNX Runtime does once while loading.

Rounding can also take part in the training (`rounded`): every step computes with the rounded
weights and corrects the exact ones, so the network learns to live with the rounding.
"""

import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import onnx
import torch
from onnx import TensorProto, helper, numpy_helper, version_converter
from torch import Tensor, nn

Bits = dict[str, int]
SHARES = 61  # factors that are tried per channel below 8 bits


def weighted_layers(model: nn.Module, size: int = 256) -> dict[str, nn.Module]:
    """Convolutions and linear layers of the exported outputs, in the order they compute."""
    names = {module: name for name, module in model.named_modules()}
    order: dict[str, nn.Module] = {}

    def remember(module: nn.Module, *_) -> None:  # a hook's answer would replace the output
        order[names[module]] = module

    hooks = [
        module.register_forward_hook(remember)
        for module in model.modules()
        if isinstance(module, nn.Conv2d | nn.Linear)
    ]
    training, device = model.training, next(model.parameters()).device
    model.eval()
    with torch.no_grad():
        model(torch.zeros(1, 3, size, size, device=device))
    model.train(training)
    for hook in hooks:
        hook.remove()
    order.pop("mask", None)  # only helps the training
    return order


def is_large(name: str, layer: nn.Module) -> bool:
    """A 1 x 1 layer between other layers. Those hold nearly all weights and bear rounding best."""
    return (
        isinstance(layer, nn.Conv2d)
        and layer.kernel_size == (1, 1)
        and "weigh" not in name
        and name != "corners"
    )


def round_weights(weight: Tensor, bits: int) -> tuple[Tensor, Tensor]:
    """Whole numbers and one factor per output channel; below 8 bits the one that loses least."""
    top = 2 ** (bits - 1) - 1
    low = -top if bits == 8 else -top - 1
    flat = weight.detach().float().flatten(1)
    largest = flat.abs().amax(1, keepdim=True).clamp(min=1e-12)
    scale = largest / top
    if bits < 8:
        shares = torch.linspace(0.4, 1, SHARES, device=weight.device)[:, None, None]
        tried = largest * shares / top
        loss = (((flat / tried).round().clamp(low, top) * tried - flat) ** 2).sum(-1)
        best = loss.argmin(0)
        scale = tried[best, torch.arange(len(flat), device=weight.device)]
    whole = (flat / scale).round().clamp(low, top)
    return whole.view_as(weight), scale.view(-1, *[1] * (weight.ndim - 1))


@contextmanager
def rounded(layers: dict[str, nn.Module], bits: Bits) -> Iterator[None]:
    """Inside, the layers hold rounded weights; gradients then apply to the exact ones."""
    exact = {name: layer.weight.detach().clone() for name, layer in layers.items() if name in bits}
    with torch.no_grad():
        for name, weight in exact.items():
            whole, scale = round_weights(weight, bits[name])
            layers[name].weight.copy_(whole * scale)
    try:
        yield
    finally:
        with torch.no_grad():
            for name, weight in exact.items():
                layers[name].weight.copy_(weight)


def sensitivity(model: nn.Module, images: Tensor) -> dict[str, float]:
    """How much the heatmaps change per weight when one layer alone gets 4 bits."""
    layers = weighted_layers(model)
    with torch.no_grad():
        wanted = torch.sigmoid(model(images)[0])
        changes = {}
        for name, layer in layers.items():
            with rounded(layers, {name: 4}):
                change = (torch.sigmoid(model(images)[0]) - wanted).abs().sum()
            changes[name] = float(change) / len(images) / layer.weight.numel()
    return changes


def choose_bits(model: nn.Module, kind: str, images: Tensor | None = None) -> Bits:
    """`w8`; `w4-w8`: 4 bits for the half of the weights that suffers least; `w4-large`: 4 bits for
    all large 1 x 1 layers."""
    layers = weighted_layers(model)
    if kind == "w8":
        return dict.fromkeys(layers, 8)
    if kind == "w4-large":
        return {name: 4 if is_large(name, layer) else 8 for name, layer in layers.items()}
    if kind != "w4-w8" or images is None:
        raise ValueError(f"cannot choose bits for {kind}")
    suffers = sensitivity(model, images)
    sizes = {name: layer.weight.numel() for name, layer in layers.items()}
    bits, seen = dict.fromkeys(layers, 4), 0
    for name in sorted(layers, key=lambda n: -suffers[n]):
        seen += sizes[name]
        if seen > sum(sizes.values()) / 2:
            break
        bits[name] = 8
    return bits


def write_small(full: Path, target: Path, bits: Bits) -> None:
    """Rewrites the fp32 file with small weights. `bits` is in the order of `weighted_layers`."""
    model = onnx.load(str(full))
    if min(bits.values()) <= 4:  # 4 bit tensors came with opset 21
        model = version_converter.convert_version(model, 21)
        model.ir_version = 10
    graph = model.graph
    stored = {tensor.name: tensor for tensor in graph.initializer}
    nodes = [n for n in graph.node if n.op_type in ("Conv", "Gemm") and n.input[1] in stored]
    if len(nodes) != len(bits):
        raise ValueError(f"{full} has {len(nodes)} layers with weights, expected {len(bits)}")
    wanted = {node.input[1]: count for node, count in zip(nodes, bits.values(), strict=True)}
    biases = {node.input[2] for node in nodes if len(node.input) > 2}
    kept, before = [], []

    def half(name: str, values: np.ndarray) -> None:
        kept.append(numpy_helper.from_array(values.astype(np.float16), f"{name}_half"))
        before.append(helper.make_node("Cast", [f"{name}_half"], [name], to=TensorProto.FLOAT))

    for tensor in graph.initializer:
        name = tensor.name
        if name in biases:
            half(name, numpy_helper.to_array(tensor))
        elif name in wanted:
            values = torch.from_numpy(numpy_helper.to_array(tensor).copy())
            whole, scale = round_weights(values, wanted[name])
            kind = TensorProto.INT4 if wanted[name] <= 4 else TensorProto.INT8
            numbers = whole.numpy().astype(np.int8).ravel()
            kept.append(helper.make_tensor(f"{name}_whole", kind, values.shape, numbers))
            half(f"{name}_scale", scale.numpy())
            before += [
                helper.make_node("Cast", [f"{name}_whole"], [f"{name}_f"], to=TensorProto.FLOAT),
                helper.make_node("Mul", [f"{name}_f", f"{name}_scale"], [name]),
            ]
        else:
            kept.append(tensor)
    everything = [*before, *graph.node]
    del graph.initializer[:], graph.node[:], graph.value_info[:]
    graph.initializer.extend(kept)
    graph.node.extend(everything)
    # Packs whole numbers as bytes; int32 lists would double the file.
    for tensor in graph.initializer:
        if tensor.data_type in (TensorProto.INT8, TensorProto.INT4) and tensor.int32_data:
            _pack(tensor)
    onnx.checker.check_model(model)
    onnx.save(model, str(target))


def _pack(tensor: TensorProto) -> None:
    values = numpy_helper.to_array(tensor)
    numbers = np.asarray(values).astype(np.int8).ravel()
    if tensor.data_type == TensorProto.INT4:
        if len(numbers) % 2:
            numbers = np.append(numbers, np.int8(0))
        low, high = numbers[::2].view(np.uint8) & 15, numbers[1::2].view(np.uint8) & 15
        raw = (low | (high << 4)).tobytes()
    else:
        raw = numbers.tobytes()
    del tensor.int32_data[:]
    tensor.raw_data = raw


def quantize(run: Path, kinds: tuple[str, ...] = ("w8", "w4-w8", "w4-large")) -> None:
    """Writes the small files next to the fp32 one. A run that was trained with rounding knows its
    own bits and gets just that file."""
    from .export import load_model

    model, config = load_model(run)
    full = run / "page-detector-256-fp32.onnx"
    chosen: dict[str, Bits] = {}
    if config.get("quantization"):
        chosen[config["quantization"]["kind"]] = json.loads((run / "bits.json").read_text())
    else:
        images = calibration_images(config).cpu()
        chosen = {kind: choose_bits(model, kind, images) for kind in kinds}
    for kind, bits in chosen.items():
        target = run / f"page-detector-256-{kind}.onnx"
        write_small(full, target, bits)
        small = sum(count == 4 for count in bits.values())
        print(f"{target.name}: {target.stat().st_size:,} bytes, {small} of {len(bits)} in 4 bits")


def calibration_images(config: dict, count: int = 64) -> Tensor:
    """Scenes from the training's own material, never from a test set."""
    from .build import PACKS
    from .render import Renderer, load_pack

    renderer = Renderer(load_pack(PACKS / "train", "cuda"), config["scene"], config["seed"] + 77)
    return renderer.batch(count).image
