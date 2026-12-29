"""Makes the smaller variants of the page detector and says how large they are.

    pip install onnx onnxruntime numpy brotli
    python variants.py <work folder>

Weight-only variants keep their small numbers in the file and turn them into floats with
Cast and Mul. ONNX Runtime works that out once, when it loads the model. DequantizeLinear is
the usual way, but it runs again for every picture, see `w8-dequantize`.
"""

import gzip
import json
import sys
from pathlib import Path

import brotli
import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper, version_converter
from onnxruntime.quantization import CalibrationDataReader, CalibrationMethod, QuantType
from onnxruntime.quantization.calibrate import create_calibrator
from onnxruntime.quantization.qdq_quantizer import QDQQuantizer

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "packages/model/src/page-detector-256-fp16.onnx"
WORK = Path(sys.argv[1])
MODELS = WORK / "models"
CALIBRATION_PICTURES = 64

ort.set_default_logger_severity(3)


def to_float32(model: onnx.ModelProto) -> onnx.ModelProto:
    """The same network with 32 bit weights and without the casts around them."""
    model = onnx.ModelProto.FromString(model.SerializeToString())
    graph = model.graph
    for tensor in graph.initializer:
        if tensor.data_type == TensorProto.FLOAT16:
            values = numpy_helper.to_array(tensor).astype(np.float32)
            tensor.CopyFrom(numpy_helper.from_array(values, tensor.name))
    names, nodes = {}, []
    outputs = {output.name for output in graph.output}
    for node in graph.node:
        for attribute in node.attribute:
            if attribute.name == "value" and attribute.t.data_type == TensorProto.FLOAT16:
                values = numpy_helper.to_array(attribute.t).astype(np.float32)
                attribute.t.CopyFrom(numpy_helper.from_array(values))
        node.input[:] = [names.get(name, name) for name in node.input]
        if node.op_type == "Cast":
            names[node.output[0]] = node.input[0]
        else:
            nodes.append(node)
    # A cast that made an output of the model: its input takes over the name.
    renamed = {names[name]: name for name in outputs if name in names}
    for node in nodes:
        node.input[:] = [renamed.get(name, name) for name in node.input]
        node.output[:] = [renamed.get(name, name) for name in node.output]
    del graph.node[:], graph.value_info[:]
    graph.node.extend(nodes)
    onnx.checker.check_model(model)
    return onnx.shape_inference.infer_shapes(model)


def layers(model: onnx.ModelProto) -> dict[str, dict]:
    """Everything with weights: its kind, its weights and its name."""
    values = {tensor.name: tensor for tensor in model.graph.initializer}
    found = {}
    weighted = [
        node for node in model.graph.node
        if node.op_type in ("Conv", "Gemm") and node.input[1] in values  # not in 8 bits already
    ]
    for i, node in enumerate(weighted):
        weight = numpy_helper.to_array(values[node.input[1]])
        group = next((a.i for a in node.attribute if a.name == "group"), 1)
        kind = (
            "first" if i == 0
            else "last" if node.name.endswith("corners/Conv") or "/page/" in node.name
            else "squeeze" if "/weigh/" in node.name
            else "depthwise" if group > 1
            else "pointwise"
        )
        found[node.input[1]] = {
            "node": node.name, "kind": kind, "weight": weight,
            "bias": node.input[2], "output": node.output[0],
        }
    return found


def round_weights(weight: np.ndarray, bits: int, search: bool) -> tuple[np.ndarray, np.ndarray]:
    """Whole numbers and one factor per channel. With `search`, the factor that loses least."""
    top = 2 ** (bits - 1) - 1
    flat = weight.reshape(len(weight), -1).astype(np.float64)
    largest = np.maximum(np.abs(flat).max(axis=1, keepdims=True), 1e-12)
    best, best_loss = largest / top, np.full(largest.shape, np.inf)
    for share in np.linspace(0.4, 1, 61) if search else [1.0]:
        scale = largest * share / top
        rounded = np.clip(np.round(flat / scale), -top - (bits < 8), top) * scale
        loss = ((rounded - flat) ** 2).sum(axis=1, keepdims=True)
        best = np.where(loss < best_loss, scale, best)
        best_loss = np.minimum(loss, best_loss)
    best = np.float64(np.float16(best))  # that is how it is stored
    best = np.maximum(best, 2.0**-24)
    whole = np.clip(np.round(flat / best), -top - (bits < 8), top).astype(np.int8)
    return whole.reshape(weight.shape), best.reshape(-1, *[1] * (weight.ndim - 1))


def weight_only(
    base: onnx.ModelProto,
    bits_of,
    *,
    dequantize: bool = False,
    packed: bool = False,
    search: bool = True,
    biases: dict[str, np.ndarray] | None = None,
) -> onnx.ModelProto:
    """@param bits_of: Gets a layer, returns its bits, or 16 to leave it alone."""
    model = onnx.ModelProto.FromString(base.SerializeToString())
    if packed:  # 4 bit tensors came with opset 21
        model = version_converter.convert_version(model, 21)
        model.ir_version = 10
    graph = model.graph
    known = layers(model)
    ours = set(known) | {layer["bias"] for layer in known.values()}
    kept, before = [], []

    def add(name: str, values: np.ndarray, kind: int) -> None:
        kept.append(helper.make_tensor(
            name, kind, values.shape,
            values.astype(np.int8).ravel() if kind == TensorProto.INT4 else values.tobytes(),
            raw=kind != TensorProto.INT4,
        ))

    def cast(source: str, target: str) -> None:
        before.append(helper.make_node("Cast", [source], [target], to=TensorProto.FLOAT))

    for tensor in graph.initializer:
        layer, name = known.get(tensor.name), tensor.name
        values = numpy_helper.to_array(tensor)
        if biases and name in biases:
            values = biases[name]
        bits = bits_of(layer) if layer else 16
        if values.dtype != np.float32 or name not in ours:
            kept.append(tensor)
        elif bits == 16:
            add(f"{name}_half", values.astype(np.float16), TensorProto.FLOAT16)
            cast(f"{name}_half", name)
        else:
            whole, scale = round_weights(values, bits, search and bits < 8)
            kind = TensorProto.INT4 if packed and bits <= 4 else TensorProto.INT8
            add(f"{name}_whole", whole, kind)
            if dequantize:
                add(f"{name}_scale", scale.ravel().astype(np.float32), TensorProto.FLOAT)
                before.append(helper.make_node(
                    "DequantizeLinear", [f"{name}_whole", f"{name}_scale"], [name], axis=0))
            else:
                add(f"{name}_scale_half", scale.astype(np.float16), TensorProto.FLOAT16)
                cast(f"{name}_scale_half", f"{name}_scale")
                cast(f"{name}_whole", f"{name}_float")
                before.append(helper.make_node("Mul", [f"{name}_float", f"{name}_scale"], [name]))
    nodes = [*before, *graph.node]
    del graph.initializer[:], graph.node[:], graph.value_info[:]
    graph.initializer.extend(kept)
    graph.node.extend(nodes)
    onnx.checker.check_model(model)
    return model


def calibration_inputs(count: int | None = None) -> list[np.ndarray]:
    rows = [r for r in json.loads((WORK / "scenes.json").read_text()) if r["set"] == "calibrate"]
    order = np.random.default_rng(1).permutation(len(rows))[:count]
    return [
        np.fromfile(WORK / f"scenes/{rows[i]['seed']}.bin", np.float32, 3 * 256 * 256)
        .reshape(1, 3, 256, 256)
        for i in order
    ]


def session(model: onnx.ModelProto) -> ort.InferenceSession:
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    return ort.InferenceSession(model.SerializeToString(), options)


def channel_means(model: onnx.ModelProto, names: list[str], pictures: list[np.ndarray]) -> dict:
    model = onnx.ModelProto.FromString(model.SerializeToString())
    model.graph.output.extend(onnx.ValueInfoProto(name=name) for name in names)
    running = session(model)
    sums: dict[str, np.ndarray] = {}
    for picture in pictures:
        for name, value in zip(names, running.run(names, {"image": picture})):
            mean = value.mean(axis=(0, *range(2, value.ndim)))
            sums[name] = sums.get(name, 0) + mean / len(pictures)
    return sums


def correct_biases(base: onnx.ModelProto, bits_of, pictures) -> dict[str, np.ndarray]:
    """Moves each bias by what rounding shifts its channel on average, from the first layer on.

    Not in the last layers: nearly all of a heatmap is background, so its mean says nothing
    about the corners.
    """
    known = [layer for layer in layers(base).values() if layer["bias"] and layer["kind"] != "last"]
    stored = {t.name: numpy_helper.to_array(t) for t in base.graph.initializer}
    wanted = channel_means(base, [layer["output"] for layer in known], pictures)
    biases: dict[str, np.ndarray] = {}
    for layer in known:
        if bits_of(layer) < 16:
            model = weight_only(base, bits_of, biases=biases)
            seen = channel_means(model, [layer["output"]], pictures)[layer["output"]]
            shift = (wanted[layer["output"]] - seen).astype(np.float32)
            biases[layer["bias"]] = stored[layer["bias"]] + shift
    return biases


class Pictures(CalibrationDataReader):
    def __init__(self, pictures: list[np.ndarray]) -> None:
        self.rest = iter(pictures)

    def get_next(self):
        picture = next(self.rest, None)
        return None if picture is None else {"image": picture}


def ranges(base_path: Path, method, pictures, **options):
    """The range of every value in the network, as ONNX Runtime's calibration sees it."""
    calibrator = create_calibrator(
        base_path, augmented_model_path=WORK / "augmented.onnx",
        calibrate_method=method, extra_options=options,
    )
    calibrator.collect_data(Pictures(pictures))
    return calibrator.compute_data()


def static(base: onnx.ModelProto, seen, only: list[str] | None = None) -> onnx.ModelProto:
    """Real 8 bit computing, of all layers or of the named ones."""
    quantizer = QDQQuantizer(
        onnx.ModelProto.FromString(base.SerializeToString()),
        True, False, QuantType.QInt8, QuantType.QUInt8, seen, only or [], [],
        ["Conv"] if only else ["Conv", "Gemm", "Mul", "Add", "Resize", "Sigmoid"], {},
    )
    quantizer.quantize_model()
    quantizer.model.topological_sort()
    return quantizer.model.model


def changes(base: onnx.ModelProto, pictures, make) -> dict[str, float]:
    """How much the heatmaps change when `make` is done to one layer only."""
    wanted = [session(base).run(["heatmaps"], {"image": p})[0] for p in pictures]
    result = {}
    for name, layer in layers(base).items():
        running = session(make(layer))
        result[name] = float(np.mean([
            np.abs(running.run(["heatmaps"], {"image": p})[0] - w).sum()
            for p, w in zip(pictures, wanted)
        ]))
    return result


def multiplications(base: onnx.ModelProto) -> dict[str, int]:
    sizes = {v.name: [d.dim_value for d in v.type.tensor_type.shape.dim] for v in base.graph.value_info}
    return {
        name: layer["weight"].size * int(np.prod(sizes.get(layer["output"], [1, 1])[2:]))
        for name, layer in layers(base).items()
    }


def main() -> None:
    MODELS.mkdir(parents=True, exist_ok=True)
    source = onnx.load(SOURCE)
    base = to_float32(source)
    onnx.save(source, MODELS / "fp16.onnx")
    onnx.save(base, MODELS / "fp32.onnx")
    pictures = calibration_inputs(CALIBRATION_PICTURES)

    def save(name: str, model: onnx.ModelProto) -> None:
        onnx.save(model, MODELS / f"{name}.onnx")
        print("made", name, flush=True)

    save("w8", weight_only(base, lambda _: 8))
    save("w8-dequantize", weight_only(base, lambda _: 8, dequantize=True))
    for bits in (7, 6, 5):
        save(f"w{bits}", weight_only(base, lambda _, b=bits: b))
    save("w4-plain", weight_only(base, lambda _: 4, packed=True, search=False))
    save("w4", weight_only(base, lambda _: 4, packed=True))
    save("w4-dequantize", weight_only(base, lambda _: 4, packed=True, dequantize=True))

    large = lambda layer: 4 if layer["kind"] == "pointwise" else 8  # noqa: E731
    save("w4-large", weight_only(base, large, packed=True))
    few = pictures[:24]
    save("w4-large-corrected",
         weight_only(base, large, packed=True, biases=correct_biases(base, large, few)))
    # The layers that hurt most per saved byte get 8 bits, until half of the weights have them.
    hurts = changes(base, few, lambda one: weight_only(
        base, lambda other: 4 if other["node"] == one["node"] else 16))
    known = layers(base)
    order = sorted(hurts, key=lambda name: -hurts[name] / known[name]["weight"].size)
    total, seen, careful = sum(layer["weight"].size for layer in known.values()), 0, set()
    for name in order:
        seen += known[name]["weight"].size
        if seen > total / 2:
            break
        careful.add(known[name]["node"])
    (WORK / "sensitivity.json").write_text(json.dumps(
        [[known[n]["node"], known[n]["kind"], int(known[n]["weight"].size), hurts[n],
          known[n]["node"] in careful] for n in order], indent=1))
    mixed = lambda layer: 8 if layer["node"] in careful else 4  # noqa: E731
    save("w4-w8", weight_only(base, mixed, packed=True))
    save("w4-w8-corrected",
         weight_only(base, mixed, packed=True, biases=correct_biases(base, mixed, few)))

    path = MODELS / "fp32.onnx"
    calibrated = {
        "minmax": ranges(path, CalibrationMethod.MinMax, pictures),
        # The usual settings make ranges symmetric (percentile) or search nothing (entropy).
        "percentile": ranges(path, CalibrationMethod.Percentile, pictures,
                             symmetric=False, percentile=99.99),
        "entropy": ranges(path, CalibrationMethod.Entropy, pictures,
                          num_bins=2048, num_quantized_bins=255),
    }
    pointwise = [layer for layer in known.values() if layer["kind"] == "pointwise"]
    for name, seen in calibrated.items():
        save(f"q8-{name}", static(base, seen))
        save(f"q8-{name}-partly", static(base, seen, [layer["node"] for layer in pointwise]))
    # Only the large layers that take 8 bits well, until this share of their work is done in 8 bits.
    for name, seen in calibrated.items():
        hurts = changes(base, few, lambda one, seen=seen: static(base, seen, [one["node"]])
                        if one["kind"] == "pointwise" else base)
        work = multiplications(base)
        order = sorted((n for n in known if known[n]["kind"] == "pointwise"),
                       key=lambda n: hurts[n] / work[n])
        for share in (50, 75):
            chosen, done = [], 0
            for n in order:
                if done + work[n] <= share / 100 * sum(work[m] for m in order):
                    chosen.append(known[n]["node"])
                    done += work[n]
            print(share, len(chosen), "of", len(order))
            model = static(base, seen, chosen)
            save(f"q8-{name}-{share}", model)
            # The layers that stay in floats need not be large in the file either.
            save(f"q8-{name}-{share}-small", weight_only(model, lambda _: 8))

    sizes = {}
    for path in sorted(MODELS.glob("*.onnx")):
        data = path.read_bytes()
        sizes[path.stem] = {
            "raw": len(data),
            "gzip": len(gzip.compress(data, 9)),
            "brotli": len(brotli.compress(data, quality=11)),
        }
        print(path.stem, sizes[path.stem], flush=True)
    (WORK / "sizes.json").write_text(json.dumps(sizes, indent=1))


if __name__ == "__main__":
    main()
