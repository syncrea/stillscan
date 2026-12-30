import pytest
import torch

from stillscan_training.render import Pack, Renderer

SCENE = {"size": 64, "oversample": 1.5, "page_free": 0.3, "cropped": 0.3}


def tiny_pack() -> Pack:
    generator = torch.Generator().manual_seed(0)

    def noise(count: int, height: int, width: int) -> torch.Tensor:
        shape = (count, 3, height, width)
        return torch.randint(256, shape, dtype=torch.uint8, generator=generator)

    return Pack(
        surfaces=noise(3, 32, 32),
        environments=noise(2, 32, 64),
        documents=torch.full((2, 3, 32, 32), 250, dtype=torch.uint8),
        aspects=torch.tensor([0.7, 1.4]),
    )


@pytest.fixture(scope="module")
def batch():
    return Renderer(tiny_pack(), SCENE, seed=5).batch(64)


def test_the_seed_fixes_every_scene(batch):
    again = Renderer(tiny_pack(), SCENE, seed=5).batch(64)
    other = Renderer(tiny_pack(), SCENE, seed=6).batch(64)
    assert torch.equal(batch.image, again.image)
    assert not torch.equal(batch.image, other.image)


def test_scenes_without_a_page_have_no_visible_corner_and_no_coverage(batch):
    empty = ~batch.present
    assert empty.any() and batch.present.any()
    assert not batch.visible[empty].any()
    assert batch.mask[empty].sum() == 0


def test_the_labels_outline_the_drawn_page(batch):
    """Complete pages: the area inside the corner labels equals the area that was drawn."""
    complete = batch.visible.all(1)
    x, y = batch.corners[complete].unbind(-1)
    labelled = (x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1) / 2
    drawn = batch.mask[complete].mean((1, 2, 3))
    assert ((labelled - drawn).abs() / labelled).median() < 0.04


def test_stacks_and_crossings_change_the_picture_but_not_the_labels():
    busy = Renderer(tiny_pack(), {**SCENE, "stacked": 1.0, "crossed": 1.0}, seed=5).batch(32)
    x, y = busy.corners.unbind(-1)
    labelled = (x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1) / 2
    complete = busy.visible.all(1)
    drawn = busy.mask[complete].mean((1, 2, 3))
    assert ((labelled[complete] - drawn).abs() / labelled[complete]).median() < 0.04
    assert torch.isfinite(busy.image).all()


def test_close_crops_keep_all_corners_in_view_with_a_small_margin():
    scene = {**SCENE, "page_free": 0, "cropped": 0.5, "close": 1.0}
    batch = Renderer(tiny_pack(), scene, seed=5).batch(64)
    assert batch.visible.all(1).float().mean() > 0.9  # curled corners may stick out
    low, high = batch.corners.amin(1), batch.corners.amax(1)
    assert low.median() < 0.1 and high.median() > 0.9
    x, y = batch.corners.unbind(-1)
    labelled = (x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1) / 2
    assert ((labelled - batch.mask.mean((1, 2, 3))).abs() / labelled).median() < 0.04


def test_new_kinds_of_scenes_leave_the_old_ones_untouched():
    """Reports compare runs on fixed scenes, so a new option at zero must change nothing."""
    kinds = (
        "stacked",
        "crossed",
        "framed",
        "banded",
        "close",
        "diamond",
        "black",
        "white",
        "mat",
        "spread",
    )
    zero = {name: 0 for name in kinds}
    old = Renderer(tiny_pack(), SCENE, seed=5).batch(16)
    new = Renderer(tiny_pack(), {**SCENE, **zero}, seed=5).batch(16)
    assert torch.equal(old.image, new.image)


def test_diamonds_stand_on_a_corner():
    scene = {**SCENE, "page_free": 0, "cropped": 0, "diamond": 1.0}
    batch = Renderer(tiny_pack(), scene, seed=5).batch(64)
    top = batch.corners[..., 1].sort(1).values
    # The upper two corners are far apart in height, unlike those of an upright page.
    assert (top[:, 1] - top[:, 0]).median() > 0.1


@pytest.mark.parametrize("kind", ["black", "white", "mat"])
def test_plain_desks_and_sheets_leave_the_labels_on_the_page(kind):
    scene = {**SCENE, "page_free": 0, "cropped": 0, kind: 1.0}
    batch = Renderer(tiny_pack(), scene, seed=5).batch(64)
    complete = batch.visible.all(1)
    x, y = batch.corners[complete].unbind(-1)
    labelled = (x * torch.roll(y, -1, 1) - torch.roll(x, -1, 1) * y).sum(1) / 2
    drawn = batch.mask[complete].mean((1, 2, 3))
    assert ((labelled - drawn).abs() / labelled).median() < 0.04
    assert torch.isfinite(batch.image).all()


def test_black_desks_stay_black_next_to_a_bright_page():
    def surroundings(**kinds) -> torch.Tensor:
        scene = {**SCENE, "page_free": 0, "cropped": 0, **kinds}
        batch = Renderer(tiny_pack(), scene, seed=5).batch(128)
        outside = torch.nn.functional.interpolate(1 - batch.mask, 64) > 0.99
        image = batch.image.mean(1, keepdim=True)
        return torch.stack([image[i][outside[i]].median() for i in range(len(image))])

    assert (surroundings(black=1.0) < 0.1).float().mean() > 0.5
    assert (surroundings() < 0.1).float().mean() < 0.2
