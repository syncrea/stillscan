import base64
import io
import json

import pytest
from PIL import Image

from stillscan_training.collected import CollectedError, import_file
from stillscan_training.photos import check_folder

CORNERS = [[40, 50], [340, 55], [335, 470], [42, 460]]
MINUTE = 60_000


def picture(shade):
    data = io.BytesIO()
    Image.new("RGB", (384, 512), (shade, 90, 90)).save(data, "JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(data.getvalue()).decode()


def entry(number, minute, **changes):
    return {
        "id": f"{number:08x}-aaaa",
        "takenAt": minute * MINUTE,
        "width": 384,
        "height": 512,
        "corners": CORNERS,
        "model": "detector 1",
        **changes,
    }


def write(path, photos, pictures=None, **changes):
    content = {
        "format": "stillscan-photos",
        "version": 1,
        "phone": {"model": "Pixel 7"},
        "photos": photos,
        **changes,
    }
    images = "".join(
        f'<img id="photo-{p.get("id")}" src="{(pictures or {}).get(p.get("id"), picture(i * 9))}">'
        for i, p in enumerate(photos)
    )
    data = json.dumps(content).replace("<", "\\u003c")
    path.write_text(
        f'<html>{images}<script type="application/json" id="photos">{data}</script></html>'
    )
    return path


def test_photos_become_scenes_that_pass_the_check(tmp_path, capsys):
    file = write(
        tmp_path / "a.html",
        [entry(1, 0), entry(2, 5, corners=None), entry(3, 60)],
    )
    root = tmp_path / "photos"
    assert import_file(file, root).added == 3
    assert {len(list(scene.glob("*.jpg"))) for scene in root.iterdir()} == {1, 2}
    assert check_folder(root) == 0
    assert "'Pixel 7': 3" in capsys.readouterr().out


def test_a_later_file_adds_only_what_is_new(tmp_path):
    root = tmp_path / "photos"
    first = [entry(1, 0), entry(2, 5)]
    import_file(write(tmp_path / "a.html", first), root)
    result = import_file(write(tmp_path / "b.html", [*first, entry(3, 9)]), root)
    assert (result.added, result.known) == (1, 2)
    assert len(list(root.iterdir())) == 1


@pytest.mark.parametrize(
    "changes",
    [{"id": "../../evil"}, {"corners": CORNERS[::-1]}, {"takenAt": "now"}, {"corners": "x"}],
)
def test_nothing_in_the_file_is_trusted(tmp_path, changes):
    root = tmp_path / "photos"
    result = import_file(write(tmp_path / "a.html", [entry(1, 0, **changes)]), root)
    assert result.added == 0
    assert len(result.problems) == 1
    assert not root.exists()


def test_a_picture_that_is_none_is_left_out(tmp_path):
    photo = entry(1, 0)
    file = write(tmp_path / "a.html", [photo], {photo["id"]: "data:image/jpeg;base64,AAAA"})
    assert import_file(file, tmp_path / "photos").problems


def test_other_files_are_refused(tmp_path):
    other = tmp_path / "other.html"
    other.write_text("<html>hello</html>")
    with pytest.raises(CollectedError):
        import_file(other, tmp_path)
    with pytest.raises(CollectedError):
        import_file(write(tmp_path / "new.html", [], version=2), tmp_path)
