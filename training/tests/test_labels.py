import numpy as np
import pytest
import torch

from stillscan_training.decode import decode
from stillscan_training.evaluate import corner_error, judge, polygon_iou, top_edge_shift
from stillscan_training.targets import corner_heatmaps, loss
from stillscan_training.train import reorient

CORNERS = torch.tensor([[[0.21, 0.13], [0.803, 0.12], [0.85, 0.907], [0.15, 0.88]]])
ALL = torch.ones(1, 4, dtype=torch.bool)


def test_decoding_a_target_returns_the_corners_below_pixel_precision():
    heatmaps = corner_heatmaps(CORNERS, ALL, 128, 1.6)
    found = decode(heatmaps[0].numpy())
    assert found.found
    assert np.abs(found.corners - CORNERS[0].numpy()).max() * 256 < 0.15


def test_a_cropped_corner_has_an_empty_map_and_is_reported_missing():
    corners = CORNERS.clone()
    corners[0, 2] = torch.tensor([1.1, 0.95])
    visible = torch.tensor([[True, True, False, True]])
    heatmaps = corner_heatmaps(corners, visible, 128, 1.6)
    assert heatmaps[0, 2].max() == 0
    found = decode(heatmaps[0].numpy())
    assert found.visible.tolist() == [True, True, False, True]
    assert not found.found


def test_no_page_means_nothing_is_found_even_with_four_peaks():
    heatmaps = corner_heatmaps(CORNERS, ALL, 128, 1.6)[0].numpy()
    assert not decode(heatmaps, page=0.2).found


@pytest.mark.parametrize("mirror", [False, True])
@pytest.mark.parametrize("turns", range(4))
def test_turning_a_scene_moves_its_corners_along(turns, mirror):
    size = 64
    heatmaps = corner_heatmaps(CORNERS, ALL, size, 1.5)
    marked = heatmaps.amax(1, keepdim=True)
    image, _, corners = reorient(marked, marked, CORNERS, turns, mirror)
    expected = corner_heatmaps(corners, ALL, size, 1.5).amax(1, keepdim=True)
    assert torch.allclose(image, expected, atol=1e-4)
    x, y = corners.unbind(-1)
    assert ((x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1) > 0).all()


def test_scores_do_not_depend_on_the_start_corner():
    truth = CORNERS[0].numpy()
    assert corner_error(np.roll(truth, 1, 0), truth) == pytest.approx(0)
    assert polygon_iou(np.roll(truth, 2, 0), truth) == pytest.approx(1)


def test_a_missed_page_scores_zero():
    empty = decode(np.zeros((4, 128, 128)))
    result = judge(empty, CORNERS[0].numpy(), np.ones(4, bool), "complete")
    assert (result.found, result.iou) == (False, 0.0)


def test_the_loss_has_finite_gradients_where_prediction_and_target_agree():
    heatmaps = torch.full((1, 4, 32, 32), -200.0, requires_grad=True)
    target = torch.zeros(1, 4, 32, 32)
    mask = torch.zeros(1, 1, 8, 8)
    parts = loss(heatmaps, torch.zeros(1, 1), mask, target, torch.tensor([False]), mask)
    parts["heatmap"].backward()
    assert torch.isfinite(heatmaps.grad).all()


def test_two_maps_on_the_same_corner_still_give_the_whole_page():
    """A page turned by 45 degrees: the maps disagree about which corner is the top left."""
    diamond = torch.tensor([[[0.5, 0.1], [0.9, 0.5], [0.5, 0.9], [0.1, 0.5]]])
    maps = corner_heatmaps(diamond, ALL, 128, 1.6)[0]
    confused = maps.clone()
    confused[1] = maps[0] * 0.9 + maps[1] * 0.6
    found = decode(confused.numpy())
    assert found.found
    assert corner_error(found.corners, diamond[0].numpy()) < 0.01


def test_three_distinct_corners_are_not_a_page():
    maps = corner_heatmaps(CORNERS, ALL, 128, 1.6)[0]
    maps[1] = torch.roll(maps[0], 2, 1)  # next to the first corner, not quite on it
    assert not decode(maps.numpy()).found


@pytest.mark.parametrize("start", range(4))
def test_a_cut_off_top_tenth_is_measured_as_such(start):
    truth = np.array([[0.2, 0.1], [0.8, 0.1], [0.8, 0.9], [0.2, 0.9]])
    cut = np.array([[0.2, 0.18], [0.8, 0.18], [0.8, 0.9], [0.2, 0.9]])
    assert top_edge_shift(np.roll(cut, start, 0), truth) == pytest.approx(0.1, abs=1e-5)
    assert top_edge_shift(np.roll(truth, start, 0), truth) == pytest.approx(0, abs=1e-5)
