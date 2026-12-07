from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import catalog_ingestor
from catalog_specs import CATALOG_SPECS
from geometry_pipeline import run_cad_pipeline


def test_grumpy_desk_pet_rebuilds_from_bundled_fixtures(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(catalog_ingestor, "REPO_STEP_CACHE_DIR", tmp_path / "absent-step-cache")
    monkeypatch.setattr(catalog_ingestor, "REPO_COTS_LIBRARY_DIR", tmp_path / "absent-cots-cache")
    catalog = CATALOG_SPECS["grumpy_desk_pet_v2"]
    result = run_cad_pipeline(catalog, output_dir=tmp_path / "exports", cache_dir=tmp_path / "cache")
    component_ids = {node["id"] for node in catalog["nodes"] if node["level"] == "component"}
    assert len(component_ids) == 23
    assert "comp_range_sensor" in component_ids
    assert not ({"comp_eye0", "comp_eye1", "comp_mesh0", "comp_mesh1"} & component_ids)
    assert result["verificationStatus"] == "composed_validated"
    assert result["validation"]["valid"]
    assert result["validation"]["interferenceCount"] == 0
    assert result["validation"]["nodeMappingComplete"]
    assert set(result["glbNodeIds"]) == component_ids
    assert {path.rsplit("/", 1)[-1] for path in result["usdzPrimPaths"]} == component_ids
    assert result["assemblySteps"] == catalog["assemblySteps"]
    sensor_step = catalog_ingestor.REPO_BUNDLED_STEP_DIR / "grumpy_desk_pet_v2" / "range_sensor.step"
    sensor_colors = {color for _, color in catalog_ingestor.read_xcaf_face_colors(sensor_step) if color}
    assert sensor_colors == {"#195773", "#c6cbd0", "#494e50", "#252c32", "#d4d8dc"}
    catalog_nodes = {node["id"]: node for node in catalog["nodes"]}
    for node in result["nodes"]:
        if node["id"] in component_ids:
            assert node["provenance"]["stepSha256"] == catalog_nodes[node["id"]]["expectedStepSha256"]
    assert "circuit operation require bench checks" in catalog["summary"]
