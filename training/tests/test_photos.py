import json

import pytest
from PIL import Image

from stillscan_training.photos import check_folder, corner_problem

GOOD = [[100, 120], [900, 130], [920, 1300], [90, 1310]]


def photo(folder, name, label, size=(1080, 1440), location=False):
    folder.mkdir(exist_ok=True)
    exif = Image.Exif()
    if location:
        exif.get_ifd(0x8825)[1] = "N"
    # Different colours, so that no two files are identical.
    colour = (len(list(folder.iterdir())) * 20, 90, 90)
    Image.new("RGB", size, colour).save(folder / name, exif=exif)
    file = folder / "labels.json"
    labels = json.loads(file.read_text()) if file.exists() else {"version": 1, "photos": {}}
    labels["photos"][name] = {"width": size[0], "height": size[1], **label}
    file.write_text(json.dumps(labels))


@pytest.mark.parametrize(
    ("corners", "expected"),
    [
        (GOOD, None),
        ([[-60, 120], *GOOD[1:]], None),  # a corner outside the photo is a valid label
        (GOOD[:3], "four"),
        (GOOD[::-1], "clockwise"),
        ([GOOD[0], GOOD[2], GOOD[1], GOOD[3]], "crossed"),
        ([[10, 10], [60, 10], [60, 60], [10, 60]], "5%"),
    ],
)
def test_corner_labels(corners, expected):
    problem = corner_problem(corners, 1080, 1440)
    assert problem is None if expected is None else expected in problem


def test_a_clean_folder_passes(tmp_path):
    photo(tmp_path / "desk-evening", "a.jpg", {"page": True, "corners": GOOD})
    photo(tmp_path / "desk-evening", "b.jpg", {"page": False, "corners": None})
    assert check_folder(tmp_path) == 0


def test_location_data_small_photos_and_missing_labels_are_reported(tmp_path, capsys):
    desk = tmp_path / "desk"
    photo(desk, "located.jpg", {"page": True, "corners": GOOD}, location=True)
    photo(desk, "small.jpg", {"page": False}, size=(640, 480))
    Image.new("RGB", (1080, 1440), (1, 2, 3)).save(desk / "new.jpg")
    assert check_folder(tmp_path) == 1
    output = capsys.readouterr().out
    assert "located.jpg contains the place" in output
    assert "small.jpg is only 640 x 480" in output
    assert "new.jpg has no label yet" in output
