from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import catalog_ingestor
from catalog_specs import CATALOG_SPECS
from geometry_pipeline import run_cad_pipeline, shape_bounds_mm


def test_grumpy_desk_pet_rebuilds_from_bundled_fixtures(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(catalog_ingestor, "REPO_STEP_CACHE_DIR", tmp_path / "absent-step-cache")
    monkeypatch.setattr(catalog_ingestor, "REPO_COTS_LIBRARY_DIR", tmp_path / "absent-cots-cache")
    catalog = CATALOG_SPECS["grumpy_desk_pet_v2"]
    result = run_cad_pipeline(catalog, output_dir=tmp_path / "exports", cache_dir=tmp_path / "cache")
    component_ids = {node["id"] for node in catalog["nodes"] if node["level"] == "component"}
    assert len(component_ids) == 20
    assert "comp_uno" in component_ids
    assert not ({"comp_headers", "comp_usb", "comp_chip"} & component_ids)
    assert "comp_range_sensor" in component_ids
    assert not ({"comp_eye0", "comp_eye1", "comp_mesh0", "comp_mesh1"} & component_ids)
    assert result["verificationStatus"] == "composed_validated"
    assert result["validation"]["valid"] is True, result["validation"]["failures"]
    assert result["validation"]["interferenceCount"] == 0
    assert result["validation"]["nodeMappingComplete"] is True
    assert result["validation"]["floatingComponentIds"] == []
    assert set(result["glbNodeIds"]) == component_ids
    assert {path.rsplit("/", 1)[-1] for path in result["usdzPrimPaths"]} == component_ids
    assert result["assemblySteps"] == catalog["assemblySteps"]
    sensor_step = catalog_ingestor.REPO_BUNDLED_STEP_DIR / "grumpy_desk_pet_v2" / "range_sensor.step"
    sensor_colors = {color for _, color in catalog_ingestor.read_xcaf_face_colors(sensor_step) if color}
    assert sensor_colors == {"#195773", "#c6cbd0", "#494e50", "#252c32", "#d4d8dc"}
    uno_step = catalog_ingestor.REPO_BUNDLED_STEP_DIR / "grumpy_desk_pet_v2" / "uno.step"
    uno_document = catalog_ingestor.read_xcaf_document(uno_step)
    uno_colors = {color for _, color in catalog_ingestor.read_xcaf_face_colors(uno_document)}
    assert uno_colors == {
        "#165e81",
        "#eef2f4",
        "#d4d8dc",
        "#c8cfd4",
        "#252c32",
        "#22272c",
        "#2f353b",
        "#7d868e",
        "#252a30",
        "#d9b04c",
        "#d9483b",
        "#3eb85b",
        "#e59a24",
    }
    lower, upper = shape_bounds_mm(catalog_ingestor.xcaf_shape(uno_document))
    assert [lo + hi for lo, hi in zip(lower, upper)] == pytest.approx([0, 0, 0], abs=0.002)
    breadboard_step = catalog_ingestor.REPO_BUNDLED_STEP_DIR / "grumpy_desk_pet_v2" / "breadboard.step"
    breadboard_colors = {
        color for _, color in catalog_ingestor.read_xcaf_face_colors(breadboard_step) if color
    }
    assert breadboard_colors == {"#e7e5da", "#363a3e", "#d9483b", "#2d6eb5", "#44494f"}
    catalog_nodes = {node["id"]: node for node in catalog["nodes"]}
    for node in result["nodes"]:
        if node["id"] in component_ids:
            assert node["provenance"]["stepSha256"] == catalog_nodes[node["id"]]["expectedStepSha256"]
    assert "circuit operation require bench checks" in catalog["summary"]


def test_bundled_fixture_takes_precedence_over_stale_repo_step_cache(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stale_cache = tmp_path / "stale-step-cache"
    stale_uno = stale_cache / "grumpy_desk_pet_v2" / "uno.step"
    stale_uno.parent.mkdir(parents=True, exist_ok=True)
    stale_uno.write_text("ISO-10303-21;\nstale-fixture\nEND-ISO-10303-21;\n", encoding="ascii")
    monkeypatch.setattr(catalog_ingestor, "REPO_STEP_CACHE_DIR", stale_cache)
    uno_node = next(node for node in CATALOG_SPECS["grumpy_desk_pet_v2"]["nodes"] if node["id"] == "comp_uno")
    resolved = catalog_ingestor.resolve_component_step(uno_node, tmp_path / "fresh-cache")
    assert resolved["sha256"] == uno_node["expectedStepSha256"]
