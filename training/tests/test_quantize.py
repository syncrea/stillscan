import numpy as np
import onnxruntime
import torch

from stillscan_training.blend import mixed
from stillscan_training.export import OPSET
from stillscan_training.model import Exported, PageDetector
from stillscan_training.quantize import (
    choose_bits,
    round_weights,
    rounded,
    weighted_layers,
    write_small,
)


def small_model() -> PageDetector:
    torch.manual_seed(0)
    return PageDetector(0.25, 16).eval()


def test_rounding_keeps_to_the_range_and_is_close():
    weight = torch.randn(8, 32, 1, 1, generator=torch.Generator().manual_seed(1))
    for bits, close in ((8, 0.02), (4, 0.25)):
        whole, scale = round_weights(weight, bits)
        assert whole.min() >= -(2 ** (bits - 1)) and whole.max() <= 2 ** (bits - 1) - 1
        assert torch.equal(whole, whole.round())
        assert ((whole * scale - weight).norm() / weight.norm()) < close


def test_the_exact_weights_come_back_and_get_the_gradient():
    model = small_model()
    layers = weighted_layers(model)
    name, layer = next(iter(layers.items()))
    before = layer.weight.detach().clone()
    with rounded(layers, choose_bits(model, "w4-large")):
        assert not torch.equal(layer.weight, before)
        model(torch.rand(1, 3, 64, 64))[0].sum().backward()
    assert torch.equal(layer.weight, before)
    assert layer.weight.grad is not None


def test_the_file_computes_what_the_rounded_network_computes(tmp_path):
    model, image = small_model(), torch.rand(1, 3, 256, 256)
    torch.onnx.export(
        Exported(model).eval(), (image,), str(tmp_path / "full.onnx"), input_names=["image"],
        output_names=["heatmaps", "page"], opset_version=OPSET, dynamo=False,
    )  # fmt: skip
    for kind in ("w8", "w4-w8", "w4-large"):
        bits = choose_bits(model, kind, image)
        write_small(tmp_path / "full.onnx", tmp_path / "small.onnx", bits)
        session = onnxruntime.InferenceSession(str(tmp_path / "small.onnx"))
        got = session.run(["heatmaps"], {"image": image.numpy()})[0]
        with rounded(weighted_layers(model), bits), torch.no_grad():
            expected = Exported(model)(image)[0].numpy()
        assert np.abs(got - expected).max() < 0.01
        assert (tmp_path / "small.onnx").stat().st_size < (tmp_path / "full.onnx").stat().st_size


def test_the_average_of_two_runs_keeps_counters() -> None:
    first = {"weight": torch.tensor([0.0, 2.0]), "batches": torch.tensor(3)}
    second = {"weight": torch.tensor([4.0, 2.0]), "batches": torch.tensor(9)}
    result = mixed(first, second, 0.25)
    assert result["weight"].tolist() == [1.0, 2.0]
    assert result["batches"].item() == 3
