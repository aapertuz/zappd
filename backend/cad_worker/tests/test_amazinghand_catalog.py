from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from amazinghand_catalog import CATALOG_PATH, SOURCE_ARCHIVE_SHA256, SOURCE_COMMIT, _load_catalog, prepare_pinned_source
import amazinghand_pipeline


def test_amazinghand_catalog_preserves_the_pinned_right_hand_assembly() -> None:
    catalog = _load_catalog(CATALOG_PATH)
    nodes = catalog["nodes"]
    all_components = [node for node in nodes if node["level"] == "component"]
    components = [node for node in all_components if node["origin"] == "open_step_catalog"]
    proposed_components = [node for node in all_components if node["origin"] != "open_step_catalog"]
    ids = {node["id"] for node in nodes}
    body_nodes = {
        node["specifications"]["mjcfBodyPath"]: node
        for node in nodes
        if node["level"] == "subsystem" and "mjcfBodyPath" in node["specifications"]
    }

    assert catalog["archetypeId"] == "amazinghand_v1"
    assert catalog["sourceCommit"] == SOURCE_COMMIT
    assert catalog["sourceArchiveSha256"] == SOURCE_ARCHIVE_SHA256
    assert catalog["sourceLicense"] == "CC-BY-4.0"
    assert catalog["softwareLicense"] == "Apache-2.0"
    assert catalog["sourceAssembly"]["kind"] == "mjcf_assembled_right_hand"
    assert catalog["sourceAssembly"]["placementStatus"].startswith("MJCF source body")
    assert catalog["sourceAssembly"]["visualOccurrenceCount"] == 162
    assert catalog["sourceAssembly"]["stepBackedOccurrenceCount"] == 42
    assert catalog["sourceAssembly"]["visualOnlyOccurrenceCount"] == 120
    assert catalog["inspectionLayout"]["kind"] == "source_mjcf_assembled_pose"
    root = next(node for node in nodes if node["parentId"] is None)
    assert root["specifications"]["assemblyPose"] == "reference pose"
    assert all("reference pose" in node["specifications"]["poseSource"] for node in components)
    assert len(catalog["relationships"]) == 9
    assert catalog["assemblySteps"] == []
    assert len(components) == 162
    assert len(proposed_components) == 9
    assert len(body_nodes) == 33
    assert sum(node["level"] == "subsystem" for node in nodes) == 35
    assert len(ids) == len(nodes)
    assert all(len(node_id) <= 80 for node_id in ids)
    assert sum(node["parentId"] is None for node in nodes) == 1
    assert all(node["parentId"] is None or node["parentId"] in ids for node in nodes)
    assert sum(node["geometry"]["kind"] == "available" for node in components) == 42
    assert sum(node["geometry"]["kind"] == "visual_only" for node in components) == 120
    assert all(node["explodeDistanceMeters"] > 0 for node in all_components)
    assert len(
        {
            (node["specifications"]["mjcfBodyPath"], node["specifications"]["mjcfGeomIndex"])
            for node in components
        }
    ) == len(components)
    assert all(
        re.fullmatch(r"[a-f0-9]{64}", node["specifications"]["sourceSha256"])
        for node in components
    )
    for node in components:
        specifications = node["specifications"]
        assert node["parentId"] == body_nodes[specifications["mjcfBodyPath"]]["id"]
        assert specifications["poseSource"].startswith("MJCF robot.xml body")
        if node["geometry"]["kind"] == "available":
            assert specifications["sourceCadPath"].startswith("cad/step/")
            assert node["sourceUrl"].startswith(
                f"https://raw.githubusercontent.com/pollen-robotics/AmazingHand/{SOURCE_COMMIT}/cad/step/"
            )
        else:
            geometry = node["geometry"]
            assert geometry["sha256"] == specifications["sourceSha256"]
            assert geometry["archiveSha256"] == SOURCE_ARCHIVE_SHA256
            assert geometry["sourceOccurrencePath"] == (
                f"{specifications['mjcfBodyPath']}/geom[{specifications['mjcfGeomIndex']}]"
            )
            assert geometry["sourceUrl"].startswith(
                f"https://raw.githubusercontent.com/pollen-robotics/AmazingHand/{SOURCE_COMMIT}/"
            )


def test_amazinghand_ingestor_rejects_a_different_archive_hash(tmp_path: Path) -> None:
    source = tmp_path / "different-source.zip"
    source.write_bytes(b"not the pinned source archive")

    with pytest.raises(ValueError, match="archive SHA-256"):
        prepare_pinned_source(source, tmp_path / "cache")


def test_amazinghand_pipeline_preserves_visual_only_occurrences_as_unverified(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    root = next(node for node in catalog["nodes"] if node["level"] == "project")
    visual = next(
        node
        for node in catalog["nodes"]
        if node["level"] == "component" and node["geometry"]["kind"] == "visual_only"
    )
    cad = next(
        node
        for node in catalog["nodes"]
        if node["level"] == "component" and node["geometry"]["kind"] == "available"
    )
    spec = {
        "nodes": [root, visual, cad]
    }

    monkeypatch.setattr(amazinghand_pipeline, "_visual_geometry", lambda _spec, _cache: {})

    def fake_run_cad_pipeline(spec: dict, output_dir: Path, cache_dir: Path, **_kwargs: dict) -> dict:
        output_dir.mkdir(parents=True, exist_ok=True)
        return {
            "nodes": [{"id": node["id"], "provenance": {}} for node in spec["nodes"]],
            "manifest": {},
            "validation": {"valid": True, "failures": []},
        }

    monkeypatch.setattr(amazinghand_pipeline, "run_cad_pipeline", fake_run_cad_pipeline)
    output_dir = tmp_path / "output"

    result = amazinghand_pipeline.run_amazinghand_pipeline(spec, output_dir, tmp_path / "cache")

    assert result["verificationStatus"] == "unverified"
    assert result["validation"]["valid"] is False
    assert result["validation"]["sourceInspection"] is True
    assert result["validation"]["inspectionLayout"] == "source_mjcf_assembled_pose"
    assert result["validation"]["stepBackedComponentIds"] == [cad["id"]]
    assert result["validation"]["visualOnlyComponentIds"] == [visual["id"]]
    assert result["validation"]["availableGeometryCount"] == 1
    assert result["nodes"][1]["geometry"] == visual["geometry"]
    assert result["nodes"][1]["provenance"]["stepSha256"] == visual["specifications"]["sourceSha256"]
    assert result["manifest"]["componentGeometry"] == {visual["id"]: visual["geometry"]}
    assert json.loads((output_dir / "manifest.json").read_text()) == result["manifest"]
    assert json.loads((output_dir / "pipeline_result.json").read_text()) == result
