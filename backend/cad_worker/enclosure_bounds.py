from __future__ import annotations

from dataclasses import dataclass, replace
from math import isfinite
from pathlib import Path

from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.TopoDS import TopoDS_Shape

from cad_pose import place_shape
from catalog_ingestor import (
    GEOMETRY_ORIGIN_POLICY,
    REPO_COTS_LIBRARY_DIR,
    REPO_STEP_CACHE_DIR,
    node_provenance_failure,
    read_step_digest,
    resolve_component_step,
    validate_step_shape,
    xcaf_shape,
)
from geometry_pipeline import shape_bounds_mm
from xbf_cache import CadAssetCache


@dataclass(frozen=True)
class AxisRange:
    min_mm: float | None
    max_mm: float | None


@dataclass(frozen=True)
class PackagingZone:
    label: str
    x_mm: AxisRange | None = None
    y_mm: AxisRange | None = None
    z_mm: AxisRange | None = None
    component_ids: frozenset[str] = frozenset()


@dataclass(frozen=True)
class ArchetypePackagingSpec:
    archetype_id: str
    zones: tuple[PackagingZone, ...]
    external_component_ids: frozenset[str] = frozenset()


@dataclass(frozen=True)
class EnvelopeViolation:
    archetype_id: str
    component_id: str
    zone_label: str
    axis: str
    side: str
    actual_mm: float
    limit_mm: float
    excess_mm: float


def _ids(prefix: str, *suffixes: str) -> frozenset[str]:
    return frozenset(prefix + suffix for suffix in suffixes)


_MULTIROTOR = "parametric_multirotor_v1"
_INTER_DECK = "inter_deck"
_QUAD_PLATE_X = AxisRange(-49.3, 49.3)
_QUAD_PLATE_Z = AxisRange(-49.4, 49.4)
_ROVER_BAY_X = AxisRange(-76.2, 76.2)
_ROVER_BAY_Z = AxisRange(-58.8, 58.8)

PACKAGING_SPECS: dict[str, ArchetypePackagingSpec] = {
    "reachy_mini_v1": ArchetypePackagingSpec(
        "reachy_mini_v1",
        (
            PackagingZone(
                "body_head_shell",
                x_mm=AxisRange(-77.5, 77.5),
                y_mm=AxisRange(0.0, 276.0),
                z_mm=AxisRange(-77.5, 77.5),
                component_ids=_ids(
                    "comp_reachy_", "power_board", "head_board", "mic_strip", "compute_module",
                    "yaw_servo", "antenna_servo_l", "antenna_servo_r",
                    *(f"servo_{index}" for index in range(1, 7)),
                ) | _ids(
                    "comp_reachy_cable_", "pwr", "usb", "spk", "fan", "cam", "mic",
                    "bat", "cm_pwr", "cm_usb", "pwr_sw",
                    *(f"c{index}" for index in range(1, 11)),
                ),
            ),
        ),
    ),
    "open_quadruped_v1": ArchetypePackagingSpec(
        "open_quadruped_v1",
        (
            PackagingZone(
                "body_bay",
                x_mm=AxisRange(-105.0, 98.0),
                y_mm=AxisRange(-52.3, 56.5),
                z_mm=AxisRange(-57.0, 57.0),
                component_ids=_ids(
                    "comp_oq_", "hub", "power_bec", "compute", "imu", "battery",
                    "battery_dc", "bec_hub_dc", "bec_compute_dc", "compute_usb", "compute_imu",
                ),
            ),
            PackagingZone(
                "leg_pwm",
                y_mm=AxisRange(None, 48.0),
                component_ids=_ids(
                    "comp_oq_", "front_pwm", "rear_pwm",
                    "front_left_upper_pwm", "front_left_knee_pwm",
                    "front_right_pwm", "front_right_upper_pwm", "front_right_knee_pwm",
                    "rear_left_pwm", "rear_left_upper_pwm", "rear_left_knee_pwm",
                    "rear_right_upper_pwm", "rear_right_knee_pwm",
                ),
            ),
        ),
    ),
    _MULTIROTOR: ArchetypePackagingSpec(
        _MULTIROTOR,
        (
            PackagingZone(
                _INTER_DECK,
                x_mm=AxisRange(-58.0, 58.0),
                z_mm=AxisRange(-58.0, 58.0),
                component_ids=_ids(
                    "comp_multi_", "esc", "fc", "pdb_bec", "rx", "esc_aux",
                ) | _ids(
                    "comp_multi_wire_", "esc_power", "esc_signal", "receiver_data",
                    "fc_5v", "esc_aux_power", "esc_aux_signal",
                ),
            ),
            PackagingZone(
                "battery_feed",
                x_mm=AxisRange(-58.0, 58.0),
                z_mm=AxisRange(-58.0, 58.0),
                component_ids=frozenset({"comp_multi_wire_main_power"}),
            ),
            PackagingZone(
                "top_deck",
                x_mm=AxisRange(-58.0, 58.0),
                z_mm=AxisRange(-58.0, 58.0),
                component_ids=_ids("comp_multi_", "gps", "telemetry")
                | _ids("comp_multi_wire_", "telemetry_data", "telemetry_5v", "gps_data"),
            ),
            PackagingZone(
                "underslung_battery",
                x_mm=AxisRange(-53.0, 53.0),
                z_mm=AxisRange(-50.0, 50.0),
                component_ids=frozenset({"comp_multi_battery"}),
            ),
        ),
        _ids("comp_multi_wire_motor_", *(str(index) for index in range(1, 7))),
    ),
    "open_source_rover_v1": ArchetypePackagingSpec(
        "open_source_rover_v1",
        (
            PackagingZone(
                "chassis_compute_bay",
                x_mm=_ROVER_BAY_X,
                y_mm=AxisRange(-42.0, 62.0),
                z_mm=_ROVER_BAY_Z,
                component_ids=_ids(
                    "comp_nova2_", "jetson_carrier", "motor_pdb", "nav_imu", "battery_pack",
                ) | _ids(
                    "comp_nova2_cable_", "battery_power", "carrier_power", "bus_coupler",
                    "ctrl_uart", "nav_imu",
                ),
            ),
            PackagingZone(
                "camera_usb",
                x_mm=_ROVER_BAY_X,
                y_mm=AxisRange(-42.0, 82.0),
                z_mm=_ROVER_BAY_Z,
                component_ids=frozenset({"comp_nova2_cable_zed_usb"}),
            ),
        ),
        _ids("comp_nova2_cable_", "servo_left", "servo_right", "drive_left", "drive_right"),
    ),
    "quadcopter_drone_v1": ArchetypePackagingSpec(
        "quadcopter_drone_v1",
        (
            PackagingZone(
                "plate_footprint",
                x_mm=_QUAD_PLATE_X,
                z_mm=_QUAD_PLATE_Z,
                component_ids=_ids(
                    "comp_quad_", "4in1_esc", "flight_controller", "elrs_receiver",
                    "pdb_bec", "gps_imu", "telemetry_beacon",
                ) | _ids(
                    "comp_quad_cable_", "pdb_esc", "pdb_fc_5v", "pdb_telemetry_5v",
                    "gps_fc", "telemetry_fc", "fc_esc", "rx_fc", "battery_esc",
                ),
            ),
            PackagingZone(
                "battery_footprint",
                x_mm=_QUAD_PLATE_X,
                z_mm=_QUAD_PLATE_Z,
                component_ids=frozenset({"comp_quad_battery_pack"}),
            ),
        ),
        _ids("comp_quad_cable_motor_", "fl", "fr", "rl", "rr"),
    ),
    "robotic_arm_3dof_v1": ArchetypePackagingSpec(
        "robotic_arm_3dof_v1",
        (
            PackagingZone(
                "base_housing",
                x_mm=AxisRange(-55.5, 55.5),
                y_mm=AxisRange(0.0, 92.0),
                z_mm=AxisRange(-60.0, 71.0),
                component_ids=frozenset({"comp_waveshare_bus_adapter", "comp_so100_power_host"})
                | _ids("comp_so100_cable_", "dc_power", "usb_host"),
            ),
        ),
        _ids("comp_so100_cable_bus_", *(str(index) for index in range(1, 7))),
    ),
    "poppy_humanoid_v1": ArchetypePackagingSpec(
        "poppy_humanoid_v1",
        (
            PackagingZone(
                "head_shell",
                x_mm=AxisRange(-66.5, 66.5),
                y_mm=AxisRange(277.6, 383.0),
                z_mm=AxisRange(-73.8, 74.4),
                component_ids=_ids(
                    "comp_poppy_", "audio_amp", "usb2ax_upper", "usb2ax_lower",
                ) | _ids(
                    "comp_poppy_cable_", "camera", "imu", "display", "audio_in", "spk_left",
                    "spk_right", "usb_upper", "usb_lower",
                ),
            ),
            PackagingZone(
                "torso_neck_head",
                x_mm=AxisRange(-78.4, 78.4),
                y_mm=AxisRange(-11.1, 383.0),
                z_mm=AxisRange(-64.0, 42.1),
                component_ids=_ids(
                    "comp_poppy_", "power_dist", "5v_buck", "upper_3p_hub",
                ) | _ids(
                    "comp_poppy_cable_", "ttl_upper", "ttl_lower", "power_upper", "power_lower",
                    "buck_in", "xu4_power", "amp_power", "smps_upper_in", "smps_lower_in",
                    "head_z", "head_y", "bust_y", "bust_x", "abs_z", "abs_y", "abs_x",
                ),
            ),
            PackagingZone(
                "rear_battery_recess",
                x_mm=AxisRange(-45.0, 45.0),
                y_mm=AxisRange(80.0, 220.0),
                z_mm=AxisRange(-80.0, -20.0),
                component_ids=_ids("comp_poppy_", "battery", "cable_batt_main"),
            ),
        ),
        _ids(
            "comp_poppy_cable_",
            *(f"{side}_{joint}" for side in ("l", "r") for joint in (
                "shoulder_y", "shoulder_x", "arm_z", "elbow_y", "hip_x", "hip_y", "hip_z",
                "knee_y", "ankle_y",
            )),
        ),
    ),
    "hex_b12_v1": ArchetypePackagingSpec(
        "hex_b12_v1",
        (
            PackagingZone(
                "body_bay",
                x_mm=AxisRange(-84.1, 83.9),
                y_mm=AxisRange(-28.8, 37.4),
                z_mm=AxisRange(-50.0, 50.0),
                component_ids=frozenset({"comp_hex_b12_power_dist", "comp_hex_b12_imu"})
                | _ids(
                    "comp_hex_b12_cable_",
                    "pdb_fuse", "pdb_tester", "fuse_relay",
                    "relay_ubec1", "relay_ubec2", "relay_ubec3",
                    "ubec1_pca1", "ubec2_pca2", "ubec3_nano",
                    "nano_pca1", "nano_pca2", "nano_imu", "nano_rf", "rf_radio",
                ),
            ),
            PackagingZone(
                "leg_pwm",
                y_mm=AxisRange(-38.0, 23.0),
                component_ids=_ids(
                    "comp_hex_b12_cable_leg_", "l1", "l2", "l3", "r1", "r2", "r3",
                ),
            ),
        ),
    ),
    "amazinghand_v1": ArchetypePackagingSpec(
        "amazinghand_v1",
        (
            PackagingZone(
                "palm_bay",
                x_mm=AxisRange(-45.0, 30.0),
                y_mm=AxisRange(18.0, 90.0),
                z_mm=AxisRange(-50.0, 62.0),
                component_ids=frozenset({"comp_amazinghand_bus_controller"})
                | _ids(
                    "comp_amazinghand_cable_",
                    "bus1_thumb1", "bus1_thumb2", "bus1_index1", "bus1_index2",
                    "bus2_ring1", "bus2_ring2", "bus2_middle1", "bus2_middle2",
                ),
            ),
        ),
    ),
    "dual_scorpion_v1": ArchetypePackagingSpec(
        "dual_scorpion_v1",
        (
            PackagingZone(
                "left_shoulder_controller",
                x_mm=AxisRange(-180.0, -125.0),
                y_mm=AxisRange(410.0, 455.0),
                z_mm=AxisRange(25.0, 50.0),
                component_ids=frozenset({"dual_scorpion_left_follower_controller"}),
            ),
            PackagingZone(
                "right_shoulder_controller",
                x_mm=AxisRange(125.0, 180.0),
                y_mm=AxisRange(410.0, 455.0),
                z_mm=AxisRange(25.0, 50.0),
                component_ids=frozenset({"dual_scorpion_right_follower_controller"}),
            ),
        ),
        frozenset(
            f"dual_scorpion_{side}_bus_to_servo_{index}"
            for side in ("left", "right")
            for index in range(1, 9)
        ),
    ),
}

_PACKAGING_ORIGINS = frozenset({"kicad_pcb_step", "cots_library_step", "procedural_harness"})
_DECK_LIMIT_COMPONENTS = {
    (_MULTIROTOR, _INTER_DECK): ("comp_multi_lower", "comp_multi_upper"),
    (_MULTIROTOR, "battery_feed"): (None, "comp_multi_upper"),
}

Bounds = tuple[tuple[float, float, float], tuple[float, float, float]]


def _cad_bounds_to_world_mm(cad_bounds: Bounds) -> Bounds:
    (xmin, ymin, zmin), (xmax, ymax, zmax) = cad_bounds
    return (xmin, zmin, -ymax), (xmax, zmax, -ymin)


def world_bounds_mm(shape: TopoDS_Shape) -> Bounds:
    return _cad_bounds_to_world_mm(shape_bounds_mm(shape))


def _conservative_world_bounds_mm(shape: TopoDS_Shape) -> Bounds:
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box, False)
    minimum, maximum = box.CornerMin(), box.CornerMax()
    return _cad_bounds_to_world_mm((
        (minimum.X(), minimum.Y(), minimum.Z()),
        (maximum.X(), maximum.Y(), maximum.Z()),
    ))


class _PackagingGeometry:
    def __init__(self, cache_dir: Path, cots_dir: Path | None) -> None:
        self.cache_dir = cache_dir
        self.fixture_dirs = (cache_dir, cots_dir, REPO_STEP_CACHE_DIR, REPO_COTS_LIBRARY_DIR)
        self.asset_cache = CadAssetCache()

    def placed_shape(self, node: dict) -> TopoDS_Shape:
        fixture = node.get("stepFixtureName")
        if not fixture:
            raise RuntimeError(f"Missing STEP fixture for packaging component {node['id']}")
        fixture_dir = next(
            (
                directory
                for directory in self.fixture_dirs
                if directory is not None and (directory / fixture).is_file()
            ),
            self.cache_dir,
        )
        step_path = fixture_dir / fixture
        shape = self._cached_brep(node, step_path)
        if shape is None:
            shape = resolve_component_step(node, fixture_dir)["shape"]
        return place_shape(shape, node)

    def _cached_brep(self, node: dict, step_path: Path) -> TopoDS_Shape | None:
        expected_digest = node.get("expectedStepSha256")
        if not expected_digest or not step_path.is_file():
            return None
        digest = read_step_digest(step_path, expected_digest)
        document = self.asset_cache._read_xbf(self.asset_cache.xbf_cache_dir / f"{digest}.xbf")
        if document is None:
            return None
        policy = GEOMETRY_ORIGIN_POLICY.get(node["origin"])
        if policy is None:
            raise RuntimeError(f"Node {node['id']} uses disallowed origin {node['origin']!r}")
        provenance_failure = node_provenance_failure(node, policy)
        if provenance_failure is not None:
            raise RuntimeError(provenance_failure)
        shape = xcaf_shape(document)
        validate_step_shape(shape, step_path)
        return shape


def _resolve_packaging_spec(
    spec: dict, geometry: _PackagingGeometry,
) -> ArchetypePackagingSpec:
    packaging = PACKAGING_SPECS[spec["archetypeId"]]
    zones = []
    nodes = {node["id"]: node for node in spec["nodes"]}
    for zone in packaging.zones:
        deck_ids = _DECK_LIMIT_COMPONENTS.get((packaging.archetype_id, zone.label))
        if deck_ids is not None:
            lower_id, upper_id = deck_ids
            lower_limit = (
                world_bounds_mm(geometry.placed_shape(nodes[lower_id]))[1][1]
                if lower_id is not None else None
            )
            upper_limit = (
                world_bounds_mm(geometry.placed_shape(nodes[upper_id]))[0][1]
                if upper_id is not None else None
            )
            zone = replace(zone, y_mm=AxisRange(lower_limit, upper_limit))
        zones.append(zone)
    return replace(packaging, zones=tuple(zones))


def _zone_violations(
    archetype_id: str,
    component_id: str,
    zone: PackagingZone,
    bounds: Bounds,
    tolerance_mm: float,
) -> list[EnvelopeViolation]:
    minimum, maximum = bounds
    violations = []
    for index, (axis, axis_range) in enumerate(
        (("x", zone.x_mm), ("y", zone.y_mm), ("z", zone.z_mm))
    ):
        if axis_range is None:
            continue
        for side, actual_mm, limit_mm, outside_direction in (
            ("min", minimum[index], axis_range.min_mm, -1.0),
            ("max", maximum[index], axis_range.max_mm, 1.0),
        ):
            if limit_mm is None:
                continue
            excess_mm = (actual_mm - limit_mm) * outside_direction
            if excess_mm > tolerance_mm:
                violations.append(EnvelopeViolation(
                    archetype_id, component_id, zone.label, axis, side,
                    actual_mm, limit_mm, excess_mm,
                ))
    return violations


def check_enclosure_containment(
    spec: dict, cache_dir: Path, *, cots_dir: Path | None = None, tolerance_mm: float = 0.5,
) -> list[EnvelopeViolation]:
    if not isfinite(tolerance_mm) or tolerance_mm < 0.0:
        raise ValueError("Packaging tolerance must be finite and nonnegative")

    geometry = _PackagingGeometry(cache_dir, cots_dir)
    packaging = _resolve_packaging_spec(spec, geometry)
    violations = []
    for node in spec["nodes"]:
        component_id = node["id"]
        zones = tuple(zone for zone in packaging.zones if component_id in zone.component_ids)
        if zones:
            shape = geometry.placed_shape(node)
            conservative_bounds = _conservative_world_bounds_mm(shape)
            if not any(
                _zone_violations(packaging.archetype_id, component_id, zone, conservative_bounds, tolerance_mm)
                for zone in zones
            ):
                continue
            bounds = world_bounds_mm(shape)
            for zone in zones:
                violations.extend(_zone_violations(
                    packaging.archetype_id, component_id, zone, bounds, tolerance_mm,
                ))
        elif node["origin"] in _PACKAGING_ORIGINS and component_id not in packaging.external_component_ids:
            violations.append(EnvelopeViolation(
                packaging.archetype_id, component_id, "unassigned", "", "", 0.0, 0.0, 0.0,
            ))
    return violations
