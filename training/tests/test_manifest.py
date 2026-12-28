import pytest

from stillscan_training.fetch import load_lock, split_of
from stillscan_training.manifest import (
    ManifestError,
    load_sources,
    require,
    require_directory,
)


def test_every_locked_asset_has_a_source_that_allows_training():
    require({asset["source"] for asset in load_lock()}, "train")


def test_a_source_without_an_entry_fails():
    with pytest.raises(ManifestError, match="no entry"):
        require(["polyhaven-textures", "found-online"], "train")


@pytest.mark.parametrize("source", ["smartdoc15-ch1", "docaligner-lcnet100"])
def test_test_and_comparison_sources_cannot_be_trained_on(source):
    with pytest.raises(ManifestError, match="may not be used for 'train'"):
        require([source], "train")


def test_an_entry_without_a_licence_fails(tmp_path):
    file = tmp_path / "sources.toml"
    file.write_text('[photos]\ntitle = "Photos"\norigin = "here"\nuse = ["train"]\n')
    with pytest.raises(ManifestError, match="licence"):
        load_sources(file)


def test_a_folder_that_belongs_to_no_source_fails(tmp_path):
    (tmp_path / "polyhaven-textures").mkdir()
    require_directory(tmp_path)
    (tmp_path / "from-a-friend").mkdir()
    with pytest.raises(ManifestError, match="from-a-friend"):
        require_directory(tmp_path)


def test_variants_of_a_surface_stay_in_one_split():
    splits = {split_of(f"oak_table_{i:03d}", grouped=True) for i in range(30)}
    assert len(splits) == 1
