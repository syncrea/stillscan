"""Makes models of one operator each, to see which ones the shipped WASM file can run.

python kernels.py <work folder>
"""

import sys
from pathlib import Path

import numpy as np
from onnx import TensorProto as T
from onnx import helper as h

FOLDER = Path(sys.argv[1]) / "kernels"
FOLDER.mkdir(parents=True, exist_ok=True)
SHAPE = [1, 4, 8, 8]


def constant(name, kind, shape, value=1):
    return h.make_tensor(name, kind, shape, np.full(int(np.prod(shape)), value).tolist())


def save(name, node, output_kind, constants, input_kind=T.FLOAT, shape=SHAPE):
    model = h.make_model(
        h.make_graph(
            [node], name,
            [h.make_tensor_value_info("x", input_kind, shape)],
            [h.make_tensor_value_info("y", output_kind, None)],
            constants,
        ),
        opset_imports=[h.make_opsetid("", 21), h.make_opsetid("com.microsoft", 1)],
        ir_version=10,
    )
    (FOLDER / f"{name}.onnx").write_bytes(model.SerializeToString())


one = constant("s", T.FLOAT, [])
for label, kind in {"float32": T.FLOAT, "float16": T.FLOAT16}.items():
    save(f"Conv {label}", h.make_node("Conv", ["x", "w"], ["y"]), kind,
         [constant("w", kind, [4, 4, 1, 1])], kind)
    save(f"HardSwish {label}", h.make_node("HardSwish", ["x"], ["y"]), kind, [], kind)
for label, kind in {"int8": T.INT8, "int4": T.INT4}.items():
    save(f"QLinearConv {label} weights",
         h.make_node("QLinearConv", ["x", "s", "z", "w", "s", "wz", "s", "z"], ["y"]), T.UINT8,
         [one, constant("z", T.UINT8, []), constant("w", kind, [4, 4, 1, 1]),
          constant("wz", kind, [], 0)], T.UINT8)
    save(f"ConvInteger {label} weights", h.make_node("ConvInteger", ["x", "w"], ["y"]), T.INT32,
         [constant("w", kind, [4, 4, 1, 1])], T.UINT8)
    save(f"DequantizeLinear {label}", h.make_node("DequantizeLinear", ["x", "s"], ["y"]),
         T.FLOAT, [one], kind)
    save(f"Cast {label} to float", h.make_node("Cast", ["x"], ["y"], to=T.FLOAT), T.FLOAT, [], kind)
save("HardSwish uint8", h.make_node("HardSwish", ["x"], ["y"]), T.UINT8, [], T.UINT8)
save("Resize uint8", h.make_node("Resize", ["x", "", "f"], ["y"]), T.UINT8,
     [h.make_tensor("f", T.FLOAT, [4], [1, 1, 2, 2])], T.UINT8)
for bits in (4, 8):
    save(f"MatMulNBits {bits} bits",
         h.make_node("MatMulNBits", ["x", "w", "f"], ["y"], domain="com.microsoft",
                     K=32, N=4, bits=bits, block_size=32), T.FLOAT,
         [constant("w", T.UINT8, [4, 1, 4 * bits]), constant("f", T.FLOAT, [4])], shape=[1, 32])
