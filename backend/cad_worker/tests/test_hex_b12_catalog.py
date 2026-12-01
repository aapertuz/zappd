from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import hex_b12_catalog
import hex_b12_pipeline
from ingest_upstream_catalog import center_and_write_step, exact_bounds_mm


def test_pinned_hex_b12_import_is_stable_after_other_step_exports(tmp_path: Path) -> None:
    archive = Path(__file__).resolve().parents[2] / "data/open_step_cache/hex_b12_pinned_source.zip"
    if not archive.is_file():
        pytest.skip("The pinned HEX-B12 archive is required for the CAD import regression")
    for index in range(2):
        center_and_write_step(BRepPrimAPI_MakeBox(2.0, 3.0, 4.0).Shape(), tmp_path / f"prior-{index}.step")
    catalog = hex_b12_catalog.prepare_pinned_source(archive, tmp_path / "cache")
    expected = json.loads(hex_b12_catalog.CATALOG_PATH.read_text(encoding="utf-8"))
    assert catalog == expected


def test_hex_b12_catalog_has_pinned_occurrences_and_unverified_engineering_state() -> None:
    catalog_path = Path(__file__).resolve().parents[3] / "src/shared/domain/catalog/assemblies/hex_b12_v1.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    nodes = catalog["nodes"]
    all_components = [node for node in nodes if node["level"] == "component"]
    source_components = [node for node in all_components if node["origin"] == "open_step_catalog"]
    proposed_boards = [node for node in all_components if node["origin"] == "kicad_pcb_step"]
    proposed_cables = [node for node in all_components if node["origin"] == "procedural_harness"]
    subsystems = [node for node in nodes if node["level"] == "subsystem"]
    ids = {node["id"] for node in nodes}
    source_paths = {node["specifications"]["sourceOccurrencePath"] for node in source_components}
    electronics_sub = next(node for node in subsystems if node["name"] == hex_b12_catalog.ELECTRONICS_SUBASSEMBLY_NAME)

    assert catalog["archetypeId"] == hex_b12_catalog.ARCHETYPE_ID
    assert catalog["rootNodeId"] == hex_b12_catalog.SOURCE_ROOT_ID
    assert nodes[0]["dimensionsMm"] == [425.0, 163.84, 469.16]
    assert len(subsystems) == 3
    assert len(source_components) == 62
    assert len(proposed_boards) == 2
    assert len(proposed_cables) == 20
    assert len(all_components) == 84
    assert len(ids) == len(nodes)
    assert len(source_paths) == len(source_components)
    assert all(node["parentId"] in {catalog["rootNodeId"], electronics_sub["id"]} for node in source_components)
    assert all(
        node["sourceUrl"].startswith(hex_b12_catalog.SOURCE_ARCHIVE_URL)
        and node["spdxLicense"] == "MIT"
        and node["specifications"]["sourceSha256"] == hex_b12_catalog.SOURCE_STEP_SHA256
        and node["specifications"]["sourceArchiveSha256"] == hex_b12_catalog.SOURCE_ARCHIVE_SHA256
        for node in source_components
    )
    assert all(
        node["id"] == hex_b12_catalog._component_id(
            node["specifications"]["sourceOccurrencePath"], node["name"]
        )
        for node in source_components
    )
    assert all(node["specifications"]["engineeringValidation"] == "Not established by source import" for node in nodes)
    assert all(
        node["specifications"]["sourceCoordinateFrame"] == "step_y_up_global_millimeters"
        and node["specifications"]["normalizedCoordinateFrame"] == "step_z_up_global_millimeters"
        and node["specifications"]["sourceToNormalizedTransform"] == "rotation_x_positive_90_degrees"
        and node["specifications"]["applicationCoordinateFrame"] == "y_up_meters"
        for node in [nodes[0], electronics_sub, *source_components]
    )
    assert len(catalog["relationships"]) == 22
    assert catalog["assemblySteps"] == []


def test_hex_b12_source_transform_maps_y_up_dimensions_to_z_up_for_export() -> None:
    source_shape = BRepPrimAPI_MakeBox(10, 20, 30).Shape()

    normalized_shape = hex_b12_catalog._source_to_normalized_frame(source_shape)

    minimum, maximum = exact_bounds_mm(normalized_shape)
    assert [round(maximum[axis] - minimum[axis], 6) for axis in range(3)] == [10, 30, 20]


def test_hex_b12_ingestor_rejects_unpinned_archives(tmp_path: Path) -> None:
    archive_path = tmp_path / "untrusted.zip"
    archive_path.write_bytes(b"untrusted archive")

    with pytest.raises(zipfile.BadZipFile):
        hex_b12_catalog._source_payloads(archive_path)


def test_hex_b12_pipeline_keeps_every_failed_check_in_the_unverified_report(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec = json.loads(
        (Path(__file__).resolve().parents[3] / "src/shared/domain/catalog/assemblies/hex_b12_v1.json").read_text(
            encoding="utf-8"
        )
    )
    nodes = spec["nodes"][:2]
    spec["nodes"] = nodes
    build_failure = "Component fixture reports open surface geometry outside CAD solids"

    def fake_run_cad_pipeline(*_args, **_kwargs):
        return {
            "nodes": [{"id": node["id"], "provenance": {}} for node in nodes],
            "manifest": {"manifestHash": "a" * 64},
            "validation": {
                "valid": True,
                "failures": [build_failure],
                "nodeMappingComplete": True,
                "maxDimensionalErrorMm": 0.05,
            },
        }

    monkeypatch.setattr(hex_b12_pipeline, "run_cad_pipeline", fake_run_cad_pipeline)
    output_dir = tmp_path / "exports"

    result = hex_b12_pipeline.run_hex_b12_pipeline(spec, output_dir, tmp_path / "cache")

    assert result["verificationStatus"] == "unverified"
    assert result["validation"]["valid"] is False
    assert result["validation"]["sourceInterferenceReport"]["status"] == "partial"
    assert result["validation"]["sourceInterferenceReport"]["limitations"] == [
        "Volumetric interference analysis was not performed for source inspection"
    ]
    assert result["engineeringReport"]["renderDimensionComparison"]["meaning"] == (
        "CAD to render bounds comparison; not manufacturing tolerance"
    )
    assert build_failure in result["engineeringReport"]["failedChecks"]
    assert all(failure in result["engineeringReport"]["failedChecks"] for failure in hex_b12_pipeline.SOURCE_INSPECTION_FAILURES)
    assert json.loads((output_dir / "engineering.json").read_text(encoding="utf-8"))["failedChecks"] == result["validation"]["failures"]
