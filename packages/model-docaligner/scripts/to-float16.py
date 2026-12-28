# /// script
# requires-python = ">=3.10"
# dependencies = ["onnx==1.20.0", "numpy>=2"]
# ///
"""Halves an ONNX model by storing its weights as float16.

Only the stored weights change. Each gets a Cast back to float32, which ONNX
Runtime folds away while loading, so the model still computes in float32 and
takes float32 input. A model that computes in float16 would gain nothing:
the WASM backend has no float16 kernels and would cast around every step.

    uv run --script scripts/to-float16.py lcnet100_h_e_bifpn_256_fp32.onnx \
        src/lcnet100-256-fp16.onnx
"""

import hashlib
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

OFFICIAL_SHA256 = "f4117b786e3a18470f3865c93f3c2bd69d9b998edd60f385574a5c665e79594e"
# Below this the Cast costs more bytes than it saves.
MIN_ELEMENTS = 256


def main(source: str, target: str) -> None:
    with open(source, "rb") as file:
        digest = hashlib.sha256(file.read()).hexdigest()
    if digest != OFFICIAL_SHA256:
        sys.exit(f"not the file from DocAligner's release 1.1.1: {digest}")

    model = onnx.load(source)
    graph = model.graph
    casts = []
    for tensor in graph.initializer:
        if tensor.data_type != TensorProto.FLOAT:
            continue
        values = numpy_helper.to_array(tensor)
        if values.size < MIN_ELEMENTS:
            continue
        half = values.astype(np.float16)
        if not np.isfinite(half).all():
            sys.exit(f"{tensor.name} does not fit into float16")
        name = tensor.name
        tensor.CopyFrom(numpy_helper.from_array(half, f"{name}_fp16"))
        casts.append(
            helper.make_node(
                "Cast", [f"{name}_fp16"], [name], f"{name}_cast", to=TensorProto.FLOAT
            )
        )
    nodes = list(graph.node)
    del graph.node[:]
    graph.node.extend(casts + nodes)
    model.doc_string = (
        "Modified for stillscan: weights stored as float16. "
        "Original: DocAligner 1.1.1, lcnet100_h_e_bifpn_256_fp32.onnx, Apache-2.0."
    )
    onnx.checker.check_model(model, full_check=True)
    onnx.save(model, target)


if __name__ == "__main__":
    main(*sys.argv[1:])
