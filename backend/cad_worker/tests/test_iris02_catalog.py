from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import catalog_ingestor
from catalog_specs import CATALOG_SPECS
from geometry_pipeline import run_cad_pipeline


def test_iris02_resolves_all_pinned_parts_without_runtime_source_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(catalog_ingestor, "REPO_STEP_CACHE_DIR", tmp_path / "absent-step-cache")
    monkeypatch.setattr(catalog_ingestor, "REPO_COTS_LIBRARY_DIR", tmp_path / "absent-cots-cache")
    catalog_path = Path(__file__).resolve().parents[3] / "src/shared/domain/catalog/assemblies/robotic_eye_v2.json"
    catalog = json.loads(catalog_path.read_text())
    components = [node for node in catalog["nodes"] if node["stepFixtureName"]]
    assert len(components) == 22
    for node in components:
        resolved = catalog_ingestor.resolve_component_step(node, tmp_path / "working-cache")
        assert resolved["hasGeometry"]
        assert resolved["targetVerifiedStatus"] == ("sourced_verified" if node["origin"] == "open_step_catalog" else "composed_validated")
        assert resolved["sha256"] == node["expectedStepSha256"]
        assert hashlib.sha256(resolved["stepPath"].read_bytes()).hexdigest() == node["expectedStepSha256"]
        assert resolved["faceCount"] >= 4
    damaged = tmp_path / "working-cache" / components[0]["stepFixtureName"]
    damaged.write_bytes(damaged.read_bytes() + b"\n")
    with pytest.raises(RuntimeError, match="SHA-256 mismatch"):
        catalog_ingestor.resolve_component_step(components[0], tmp_path / "working-cache")


def test_iris02_pipeline_preserves_static_geometry_identity_and_validation_limits(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(catalog_ingestor, "REPO_STEP_CACHE_DIR", tmp_path / "absent-step-cache")
    monkeypatch.setattr(catalog_ingestor, "REPO_COTS_LIBRARY_DIR", tmp_path / "absent-cots-cache")
    catalog = CATALOG_SPECS["robotic_eye_v2"]
    result = run_cad_pipeline(catalog, output_dir=tmp_path / "exports", cache_dir=tmp_path / "cache")
    component_ids = {node["id"] for node in catalog["nodes"] if node["level"] == "component"}
    assert result["verificationStatus"] == "unverified"
    assert not result["validation"]["valid"]
    assert result["validation"]["electricalValid"] is False
    assert any("stall current" in failure for failure in result["validation"]["electricalFailures"])
    assert result["validation"]["interferenceCount"] == 0
    assert result["validation"]["nodeMappingComplete"]
    assert set(result["glbNodeIds"]) == component_ids
    assert {path.rsplit("/", 1)[-1] for path in result["usdzPrimPaths"]} == component_ids
    assert result["assemblySteps"] == catalog["assemblySteps"]
    assert {node["provenance"]["origin"] for node in result["nodes"]} == {"parametric_cad", "open_step_catalog", "kicad_pcb_step", "procedural_harness"}
    assert "powered kinematics and electrical operation are unverified" in catalog["summary"]
