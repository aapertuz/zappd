from __future__ import annotations

import sys
from hashlib import sha256
from pathlib import Path

import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from catalog_ingestor import REPO_STEP_CACHE_DIR
from catalog_specs import CATALOG_SPECS
from enclosure_bounds import (
    PACKAGING_SPECS,
    ArchetypePackagingSpec,
    AxisRange,
    EnvelopeViolation,
    PackagingZone,
    check_enclosure_containment,
)


PENDING_ENCLOSURE_FIXES = {
    "open_quadruped_v1",
    "parametric_multirotor_v1",
    "open_source_rover_v1",
    "quadcopter_drone_v1",
    "robotic_arm_3dof_v1",
}


@pytest.mark.parametrize("archetype_id", CATALOG_SPECS)
def test_catalog_packaging_baseline(archetype_id: str) -> None:
    tolerance_mm = 0.0 if archetype_id == "poppy_humanoid_v1" else 0.5
    violations = check_enclosure_containment(
        CATALOG_SPECS[archetype_id], REPO_STEP_CACHE_DIR, tolerance_mm=tolerance_mm,
    )
    assert all(violation.zone_label != "unassigned" for violation in violations), violations
    if archetype_id in PENDING_ENCLOSURE_FIXES:
        assert len(violations) > 0
    else:
        assert violations == []


@pytest.fixture
def synthetic_zone(monkeypatch: pytest.MonkeyPatch) -> str:
    archetype_id = "synthetic"
    zone = PackagingZone(
        "bay",
        x_mm=AxisRange(-5.0, 5.0),
        y_mm=AxisRange(0.0, 5.0),
        z_mm=AxisRange(-5.0, 5.0),
        component_ids=frozenset({"pcb", "harness"}),
    )
    monkeypatch.setitem(
        PACKAGING_SPECS, archetype_id, ArchetypePackagingSpec(archetype_id, (zone,)),
    )
    return archetype_id


def _step_box(
    directory: Path, component_id: str, origin: str, position_m: tuple[float, float, float],
) -> dict:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{component_id}.step"
    writer = STEPControl_Writer()
    assert writer.Transfer(BRepPrimAPI_MakeBox(2.0, 2.0, 2.0).Shape(), STEPControl_AsIs) == IFSelect_RetDone
    assert writer.Write(str(path)) == IFSelect_RetDone
    return {
        "id": component_id,
        "origin": origin,
        "stepFixtureName": path.name,
        "sourceUrl": "https://example.invalid/synthetic-box",
        "spdxLicense": "MIT",
        "expectedStepSha256": sha256(path.read_bytes()).hexdigest(),
        "restPositionMeters": position_m,
    }


def test_protruding_pcb_reports_exact_maximum(tmp_path: Path, synthetic_zone: str) -> None:
    cots_dir = tmp_path / "cots"
    pcb = _step_box(cots_dir, "pcb", "kicad_pcb_step", (0.005, 0, 0))
    spec = {"archetypeId": synthetic_zone, "nodes": [pcb]}

    assert check_enclosure_containment(spec, tmp_path / "cache", cots_dir=cots_dir) == [
        EnvelopeViolation(synthetic_zone, "pcb", "bay", "x", "max", 7.0, 5.0, 2.0),
    ]


def test_protruding_harness_reports_exact_world_z_minimum(tmp_path: Path, synthetic_zone: str) -> None:
    harness = _step_box(tmp_path, "harness", "procedural_harness", (0, 0, -0.004))
    spec = {"archetypeId": synthetic_zone, "nodes": [harness]}

    assert check_enclosure_containment(spec, tmp_path) == [
        EnvelopeViolation(synthetic_zone, "harness", "bay", "z", "min", -6.0, -5.0, 1.0),
    ]


def test_unassigned_component_is_reported(tmp_path: Path, synthetic_zone: str) -> None:
    added = {"id": "added", "origin": "cots_library_step"}
    spec = {"archetypeId": synthetic_zone, "nodes": [added]}

    violations = check_enclosure_containment(spec, tmp_path)

    assert [(violation.component_id, violation.zone_label) for violation in violations] == [
        ("added", "unassigned"),
    ]


@pytest.mark.parametrize("x_mm", [3.25, 3.5])
def test_component_within_tolerance_has_no_violation(
    tmp_path: Path, synthetic_zone: str, x_mm: float,
) -> None:
    pcb = _step_box(tmp_path, "pcb", "kicad_pcb_step", (x_mm / 1000, 0, 0))
    spec = {"archetypeId": synthetic_zone, "nodes": [pcb]}

    assert check_enclosure_containment(spec, tmp_path) == []
    assert len(check_enclosure_containment(spec, tmp_path, tolerance_mm=0.0)) == 1


@pytest.mark.parametrize(
    ("lower_top_mm", "upper_bottom_mm", "expected"),
    [
        (
            0,
            20,
            [EnvelopeViolation(
                "parametric_multirotor_v1", "comp_multi_esc_aux", "inter_deck",
                "y", "max", 21.0, 20.0, 1.0,
            )],
        ),
        (0, 32, []),
        (
            20,
            52,
            [EnvelopeViolation(
                "parametric_multirotor_v1", "comp_multi_esc_aux", "inter_deck",
                "y", "min", 19.0, 20.0, 1.0,
            )],
        ),
    ],
)
def test_inter_deck_bounds_follow_the_placed_plates(
    tmp_path: Path, lower_top_mm: int, upper_bottom_mm: int, expected: list[EnvelopeViolation],
) -> None:
    lower = _step_box(
        tmp_path, "comp_multi_lower", "parametric_cad", (0, (lower_top_mm - 2) / 1000, 0),
    )
    upper = _step_box(
        tmp_path, "comp_multi_upper", "parametric_cad", (0, upper_bottom_mm / 1000, 0),
    )
    esc = _step_box(tmp_path, "comp_multi_esc_aux", "kicad_pcb_step", (0, 0.019, 0))
    external = {"id": "comp_multi_wire_motor_6", "origin": "procedural_harness"}
    spec = {"archetypeId": "parametric_multirotor_v1", "nodes": [lower, upper, esc, external]}

    assert check_enclosure_containment(spec, tmp_path) == expected
