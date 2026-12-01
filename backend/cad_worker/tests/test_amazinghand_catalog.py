from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from amazinghand_catalog import CATALOG_PATH, SOURCE_ARCHIVE_SHA256, SOURCE_COMMIT, _load_catalog, prepare_pinned_source
from catalog_ingestor import InvalidBRepError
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

    monkeypatch.setattr(
        amazinghand_pipeline,
        "analyze_source_interference",
        lambda _spec, _cache: {
            "status": "partial",
            "solidCount": 1,
            "possiblePairCount": 0,
            "candidatePairCount": 0,
            "intersectionCount": 0,
            "unresolvedPairCount": 0,
            "volumeThresholdMm3": 0.001,
            "aabbToleranceMm": 1e-7,
            "excludedComponents": [],
            "pairs": [],
            "limitations": [],
            "sourceComponents": [],
        },
    )

    def fake_run_cad_pipeline(spec: dict, output_dir: Path, cache_dir: Path, **_kwargs: dict) -> dict:
        output_dir.mkdir(parents=True, exist_ok=True)
        return {
            "nodes": [{"id": node["id"], "provenance": {}} for node in spec["nodes"]],
            "manifest": {},
            "validation": {
                "valid": True,
                "failures": [],
                "nodeMappingComplete": True,
                "maxDimensionalErrorMm": 0.02,
            },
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


def test_amazinghand_pipeline_excludes_invalid_step_geometry_with_reports(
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
    step_nodes = [
        node
        for node in catalog["nodes"]
        if node["level"] == "component" and node["geometry"]["kind"] == "available"
    ][:2]
    rejected, retained = step_nodes
    rejected["stepFixtureName"] = "rejected.step"
    retained["stepFixtureName"] = "retained.step"
    spec = {"archetypeId": catalog["archetypeId"], "nodes": [root, visual, rejected, retained]}
    source_failure = "BRepCheck_Analyzer invalid topology in rejected.step"

    monkeypatch.setattr(amazinghand_pipeline, "_visual_geometry", lambda _spec, _cache: {})

    def resolve_component_step(node: dict, _cache_dir: Path, _asset_cache: object) -> dict:
        if node["id"] == rejected["id"]:
            raise InvalidBRepError(source_failure)
        return {"hasGeometry": True}

    monkeypatch.setattr(amazinghand_pipeline, "resolve_component_step", resolve_component_step)

    def fake_run_cad_pipeline(
        source_spec: dict,
        output_dir: Path,
        _cache_dir: Path,
        **kwargs: dict,
    ) -> dict:
        assert kwargs["allow_partial_geometry"] is True
        assert kwargs["check_interference"] is False
        failed_node = next(node for node in source_spec["nodes"] if node["id"] == rejected["id"])
        assert failed_node["geometry"] == {"kind": "unavailable", "reason": source_failure}
        assert failed_node["stepFixtureName"] is None
        rendered_ids = [visual["id"], retained["id"]]
        return {
            "nodes": [{"id": node["id"], "provenance": {}} for node in source_spec["nodes"]],
            "manifest": {},
            "validation": {
                "valid": False,
                "brepValid": True,
                "failures": [],
                "nodeMappingComplete": True,
                "maxDimensionalErrorMm": 0.02,
                "interferenceCount": 0,
            },
            "glbNodeIds": rendered_ids,
            "usdzPrimPaths": [f"/World/{node_id}" for node_id in rendered_ids],
        }

    monkeypatch.setattr(amazinghand_pipeline, "run_cad_pipeline", fake_run_cad_pipeline)
    monkeypatch.setattr(
        amazinghand_pipeline,
        "analyze_source_interference",
        lambda _spec, _cache: {
            "status": "partial",
            "solidCount": 1,
            "possiblePairCount": 0,
            "candidatePairCount": 0,
            "intersectionCount": 0,
            "unresolvedPairCount": 0,
            "volumeThresholdMm3": 0.001,
            "aabbToleranceMm": 1e-7,
            "excludedComponents": [{"componentId": rejected["id"]}],
            "pairs": [],
            "limitations": ["Unavailable source geometry is excluded"],
            "sourceComponents": [],
        },
    )
    output_dir = tmp_path / "output"

    result = amazinghand_pipeline.run_amazinghand_pipeline(spec, output_dir, tmp_path / "cache")

    failed_output = next(node for node in result["nodes"] if node["id"] == rejected["id"])
    assert failed_output["geometry"] == {"kind": "unavailable", "reason": source_failure}
    assert failed_output["provenance"]["stepSha256"] == rejected["specifications"]["sourceSha256"]
    assert result["validation"]["brepValid"] is True
    assert result["validation"]["nodeMappingComplete"] is True
    assert result["validation"]["unavailableComponentIds"] == [rejected["id"]]
    assert result["validation"]["sourceInterferenceReport"]["solidCount"] == 1
    assert result["validation"]["engineeringReport"]["rejectedCadComponentIds"] == sorted(
        [rejected["id"], visual["id"]]
    )
    assert result["manifest"]["componentGeometry"] == {
        rejected["id"]: failed_output["geometry"],
        visual["id"]: visual["geometry"],
    }
    assert any(source_failure in failure for failure in result["validation"]["failures"])
    assert (output_dir / "interference.json").is_file()
    assert (output_dir / "engineering.json").is_file()
    assert json.loads((output_dir / "pipeline_result.json").read_text()) == result
