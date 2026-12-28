import math

import pytest
import torch

from stillscan_training.geometry import (
    inside_frame,
    order_corners,
    page_corners,
    project,
    sample_cameras,
    visible_share,
)

UPRIGHT = torch.tensor([[[0.2, 0.1], [0.8, 0.12], [0.85, 0.9], [0.15, 0.88]]])


@pytest.mark.parametrize("shift", range(4))
def test_corners_start_at_the_top_left_whichever_way_the_text_runs(shift):
    assert torch.equal(order_corners(torch.roll(UPRIGHT, shift, 1)), UPRIGHT)


def test_a_known_homography_puts_the_corners_where_expected():
    # Scale by a half, move to the frame's centre.
    homography = torch.tensor([[[0.5, 0, 0.5], [0, 0.5, 0.5], [0, 0, 1]]])
    corners = project(homography, page_corners(torch.tensor([[0.4, 0.5]])))
    expected = torch.tensor([[[0.3, 0.25], [0.7, 0.25], [0.7, 0.75], [0.3, 0.75]]])
    assert torch.allclose(corners, expected)


def test_projection_and_its_inverse_cancel_out():
    homography = torch.tensor([[[0.9, 0.1, 0.4], [-0.1, 0.8, 0.5], [0.2, 0.1, 1]]])
    points = torch.rand(1, 20, 2, generator=torch.Generator().manual_seed(1)) - 0.5
    back = project(torch.linalg.inv(homography), project(homography, points))
    assert torch.allclose(back, points, atol=1e-5)


def test_a_corner_outside_the_frame_is_not_visible():
    corners = torch.tensor([[[-0.01, 0.2], [0.9, 0.2], [0.9, 1.2], [0.1, 0.9]]])
    assert inside_frame(corners).tolist() == [[False, True, False, True]]


def test_sampled_cameras_deliver_what_was_asked_for():
    generator = torch.Generator().manual_seed(3)
    aspect = torch.full((400,), 210 / 297)
    cropped = torch.arange(400) % 2 == 0
    cameras, _ = sample_cameras(aspect, cropped, generator)
    complete = inside_frame(cameras.corners).all(1)
    assert (complete == ~cropped).float().mean() > 0.97
    assert (visible_share(cameras.homography, cameras.half) > 0.03).all()
    # All pages face the camera, so their corners run clockwise.
    x, y = cameras.corners.unbind(-1)
    area = (x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1)
    assert (area > 0).all()


def test_the_page_keeps_its_aspect_ratio_under_a_frontal_camera():
    """Undoing the camera must give back the page's own proportions."""
    generator = torch.Generator().manual_seed(4)
    aspect = torch.full((50,), 0.5)
    cameras, _ = sample_cameras(aspect, torch.zeros(50, dtype=torch.bool), generator)
    local = project(torch.linalg.inv(cameras.homography), cameras.corners)
    sides = (local - torch.roll(local, -1, 1)).norm(dim=-1)
    assert torch.allclose(sides[:, 0] / sides[:, 1], torch.tensor(0.5), atol=1e-3)
    assert math.isclose(float(sides[:, 1].mean()), 1.0, abs_tol=1e-3)
