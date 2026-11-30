from __future__ import annotations

import json
import re
import sys
from types import ModuleType
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import cli


CATALOG_PATH = (
    Path(__file__).resolve().parents[3]
    / "src"
    / "shared"
    / "domain"
    / "data"
    / "dual_scorpion_v1.json"
)


def test_dual_scorpion_catalog_preserves_pinned_part_identity_and_frames() -> None:
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    nodes = catalog["nodes"]
    components = [node for node in nodes if node["category"] == "cad_part"]
    ids = {node["id"] for node in nodes}

    assert catalog["archetypeId"] == "dual_scorpion_v1"
    assert catalog["sourceCommit"] == "cc5b46ca9611ea5568b017bc5bff9f01945d25a3"
    assert catalog["sourceArchiveSha256"] == "236fc7e45a0bc09d1368047243eb19913b6970dc3bc21e997b47d5ca76a7647b"
    assert catalog["sourceLicense"] == "Apache-2.0"
    assert len(components) == 70
    assert sum(node["geometry"]["kind"] == "available" for node in components) == 57
    assert sum(node["geometry"]["kind"] == "unavailable" for node in components) == 13
    assert len(ids) == len(nodes)
    assert sum(node["parentId"] is None for node in nodes) == 1
    assert all(node["parentId"] is None or node["parentId"] in ids for node in nodes)
    assert all(re.fullmatch(r"[a-f0-9]{64}", node["specifications"]["sourceSha256"]) for node in components)
    assert all("raw.githubusercontent.com" in node["sourceUrl"] for node in components)
    assert all(node["sourceUrl"].startswith("https://raw.githubusercontent.com/momoiorg-repository/dual_scorpion/" + catalog["sourceCommit"] + "/STEP/follower/") for node in components)
    assert all(node["parentId"] == f"dual_scorpion_{node['specifications']['urdfLinkName']}" for node in components)
    assert all(node["explodeDistanceMeters"] > 0 for node in nodes if node["parentId"] is not None)
    assert catalog["relationships"] == []
    assert catalog["assemblySteps"] == []
    assert catalog["sourceAlignment"]["matchedStepParts"] == 70
    assert catalog["sourceAlignment"]["maximumCollisionBoundsErrorMm"] < 1.0
    assert catalog["sourceAlignment"]["maximumAcceptedErrorMm"] == 1.0

    base = next(node for node in components if node["id"] == "dual_scorpion_part_base")
    assert base["restPositionMeters"] == [-0.000646, 0.010686, 0.001696]
    assert base["specifications"]["sourceCoordinateFrame"] == "step_z_up_global_millimeters"


def test_follower_circuit_maps_the_pinned_driver_and_urdf() -> None:
    import dual_scorpion_catalog as catalog_module

    archive_path = catalog_module.REPO_ROOT / "backend/data/open_step_cache/dual_scorpion_source.zip"
    if not archive_path.is_file():
        pytest.skip("Pinned Dual Scorpion source archive is not cached")

    catalog = catalog_module._load_catalog(catalog_module.CATALOG_PATH)
    circuit = catalog["followerCircuit"]
    archive, prefix = catalog_module._read_archive(archive_path)
    with archive:
        urdf, _ = catalog_module._read_urdf(archive, prefix)
        catalog_module._verify_follower_circuit_sources(circuit, archive, prefix, urdf, catalog["nodes"])

        driver_path = circuit["driver"]["url"].removeprefix(f"{catalog_module.SOURCE_RAW_BASE}/")
        driver = archive.read(f"{prefix}{driver_path}").decode()
        motor_definitions = re.findall(r'"(joint\d+|gripper)": Motor\((\d+), "([^"]+)",', driver)
        assert motor_definitions == [
            (servo["driverName"], str(servo["busId"]), circuit["servoModel"].lower())
            for servo in circuit["servos"]
        ]
        for side in ("left", "right"):
            assert re.search(
                rf"self\.{side}_bus = FeetechMotorsBus\(\s*"
                rf"port=self\.config\.{side}_arm_port,\s*motors=_arm_motors\(",
                driver,
            )

        guide_path = circuit["buildGuide"]["url"].removeprefix(f"{catalog_module.SOURCE_RAW_BASE}/")
        guide = archive.read(f"{prefix}{guide_path}").decode()
        assert f'{circuit["servoModel"]} Servo {circuit["nominalServoVoltageV"]}V' in guide

        circuit_with_wrong_digest = {**circuit, "driver": {**circuit["driver"], "sha256": "0" * 64}}
        with pytest.raises(ValueError, match="follower circuit source SHA-256 mismatch"):
            catalog_module._verify_follower_circuit_sources(
                circuit_with_wrong_digest, archive, prefix, urdf, catalog["nodes"]
            )


def test_proposed_layout_rebuilds_the_pinned_three_conductor_cables(tmp_path: Path) -> None:
    from cable_router import route_harness_for_node
    from dual_scorpion_catalog import CATALOG_PATH as ASSEMBLY_PATH

    catalog = json.loads(ASSEMBLY_PATH.read_text())
    cables = [node for node in catalog["nodes"] if node["origin"] == "procedural_harness"]
    assert len(cables) == 16
    for cable in cables:
        routed = route_harness_for_node(cable, catalog, tmp_path)
        assert routed["sha256"] == cable["expectedStepSha256"]
        assert len(routed["conductorColors"]) == 3
        assert routed["restPositionMeters"] == pytest.approx(cable["restPositionMeters"])


def test_cli_persists_pipeline_wrapper_metadata_for_cached_inspection(
    tmp_path: Path, monkeypatch
) -> None:
    catalog_module = ModuleType("dual_scorpion_catalog")
    catalog_module.CATALOG_PATH = tmp_path / "catalog.json"
    catalog_module.download_pinned_archive = lambda path: path
    catalog_module.prepare_pinned_source = lambda archive, cache, catalog: {"nodes": []}
    pipeline_module = ModuleType("dual_scorpion_pipeline")
    pipeline_module.run_dual_scorpion_pipeline = lambda spec, output_dir, cache_dir, inject_collision_test: {
        "archetypeId": "dual_scorpion_v1",
        "verificationStatus": "unverified",
        "validation": {"sourceInspection": True},
    }
    monkeypatch.setitem(sys.modules, "dual_scorpion_catalog", catalog_module)
    monkeypatch.setitem(sys.modules, "dual_scorpion_pipeline", pipeline_module)
    output_dir = tmp_path / "exports"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "cli.py",
            "--archetype",
            "dual_scorpion_v1",
            "--source-archive",
            "pinned.zip",
            "--output-dir",
            str(output_dir),
        ],
    )

    assert cli.main() == 0

    result = json.loads((output_dir / "pipeline_result.json").read_text(encoding="utf-8"))
    assert result["validation"]["sourceInspection"] is True


def test_worker_uses_shared_assembly_nodes_with_pinned_source_metadata(monkeypatch, tmp_path):
    import dual_scorpion_catalog as catalog_module

    source_path = tmp_path / "src/shared/domain/data/dual_scorpion_v1.json"
    source_path.parent.mkdir(parents=True)
    source_path.write_text(json.dumps({
        "archetypeId": "dual_scorpion_v1",
        "sourceCommit": catalog_module.SOURCE_COMMIT,
        "nodes": [{"id": "old_source_node"}],
    }))
    assembly_path = tmp_path / "assembly.json"
    assembly_path.write_text(json.dumps({"nodes": [{"id": "shared_assembly_node"}]}))
    monkeypatch.setattr(catalog_module, "REPO_ROOT", tmp_path)

    catalog = catalog_module._load_catalog(assembly_path)

    assert catalog["nodes"] == [{"id": "shared_assembly_node"}]
    assert catalog["sourceCommit"] == catalog_module.SOURCE_COMMIT
