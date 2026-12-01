from __future__ import annotations

from copy import deepcopy
from pathlib import Path
from typing import Any

from cable_router import route_harness_for_node
from catalog_ingestor import REPO_COTS_LIBRARY_DIR, read_step_digest
from cots_catalog import get_cots_part


ELECTRONICS_SUBSYSTEM_ID = "sub_amazinghand_electronics"
WIRING_SUBSYSTEM_ID = "sub_amazinghand_wiring"
CONTROLLER_NODE_ID = "comp_amazinghand_bus_controller"
CONTROLLER_COTS_ID = "kicad_so100_bus_servo_adapter"
SOURCE_LICENSE = "CC-BY-4.0"
ELECTRICAL_LIMITS = (
    "Proposed Waveshare-compatible serial bus controller placement and SCS0009 daisy-chain routes are visual inspection references.",
    "Servo stall current, 6V supply wiring, and cable flex clearance during finger actuation remain unverified.",
)

SERVO_IDS = {
    "thumb_inner": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_20",
    "thumb_outer": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_3",
    "index_outer": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_0",
    "index_inner": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_12",
    "ring_outer": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_15",
    "ring_inner": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_18",
    "middle_outer": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_11",
    "middle_inner": "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_14",
}


def prepare_amazinghand_board_fixtures(spec: dict[str, Any], cache_dir: Path) -> None:
    from build_cots_library import build_pinned_board_fixture

    fixtures = {
        node["stepFixtureName"]: node["expectedStepSha256"]
        for node in spec["nodes"]
        if node.get("origin") == "kicad_pcb_step" and node.get("stepFixtureName")
    }
    for filename, digest in fixtures.items():
        cached = cache_dir / filename
        library = REPO_COTS_LIBRARY_DIR / filename
        if cached.is_file():
            read_step_digest(cached, digest)
        elif library.is_file():
            read_step_digest(library, digest)
        else:
            build_pinned_board_fixture(Path(filename).stem, cached, digest)


def _servo_ports(
    in_local: list[float],
    in_exit: list[float],
    out_local: list[float] | None = None,
    out_exit: list[float] | None = None,
) -> list[dict[str, Any]]:
    colors = ["#cc2929", "#222428", "#e5c158"]
    ports = [
        {
            "portId": "port_servo_in",
            "label": "Proposed incoming SCS0009 TTL bus",
            "connectorType": "3-pin JST-PH serial servo lead",
            "busKind": "ttl_serial",
            "role": "bidirectional",
            "minVoltageV": 4.8,
            "nominalVoltageV": 5.5,
            "maxVoltageV": 6.0,
            "maxCurrentA": 1.0,
            "wireColorsHex": colors,
            "localPositionMeters": in_local,
            "exitDirection": in_exit,
        }
    ]
    if out_local is not None and out_exit is not None:
        ports.append(
            {
                "portId": "port_servo_out",
                "label": "Proposed outgoing SCS0009 TTL bus",
                "connectorType": "3-pin JST-PH serial servo lead",
                "busKind": "ttl_serial",
                "role": "bidirectional",
                "minVoltageV": 4.8,
                "nominalVoltageV": 5.5,
                "maxVoltageV": 6.0,
                "maxCurrentA": 1.0,
                "wireColorsHex": colors,
                "localPositionMeters": out_local,
                "exitDirection": out_exit,
            }
        )
    return ports


def _subsystem_node(
    node_id: str,
    name: str,
    root_id: str,
    source_url: str,
    source_name: str,
    source_sha: str,
) -> dict[str, Any]:
    return {
        "id": node_id,
        "parentId": root_id,
        "name": name,
        "level": "subsystem",
        "depth": 1,
        "category": "assembly",
        "colorHex": "#cbd5e1",
        "dimensionsMm": [0.0, 0.0, 0.0],
        "restPositionMeters": [0.0, 0.0, 0.0],
        "explodeDirection": [0.0, 0.0, 1.0],
        "explodeDistanceMeters": 0.035,
        "materialHint": "unspecified",
        "origin": "open_step_catalog",
        "spdxLicense": SOURCE_LICENSE,
        "sourceUrl": source_url,
        "sourceName": source_name,
        "stepFixtureName": None,
        "geometry": {"kind": "assembly"},
        "specifications": {
            "sourceSha256": source_sha,
            "engineeringValidation": "Not established by source import",
        },
    }


def apply_amazinghand_electronics(spec: dict[str, Any], cache_dir: Path) -> dict[str, Any]:
    board = get_cots_part(CONTROLLER_COTS_ID)
    if board is None:
        raise ValueError(f"Missing COTS controller part {CONTROLLER_COTS_ID}")

    composed = deepcopy(spec)
    nodes = composed["nodes"] = [
        node
        for node in composed["nodes"]
        if node["id"] not in {ELECTRONICS_SUBSYSTEM_ID, WIRING_SUBSYSTEM_ID}
        and node["parentId"] not in {ELECTRONICS_SUBSYSTEM_ID, WIRING_SUBSYSTEM_ID}
    ]
    by_id = {node["id"]: node for node in nodes}
    root = by_id[composed["rootNodeId"]]
    source_sha = root["specifications"]["sourceSha256"]

    nodes.append(
        _subsystem_node(
            ELECTRONICS_SUBSYSTEM_ID,
            "Proposed bus electronics",
            composed["rootNodeId"],
            root["sourceUrl"],
            root["sourceName"],
            source_sha,
        )
    )
    nodes.append(
        _subsystem_node(
            WIRING_SUBSYSTEM_ID,
            "Proposed servo wiring harnesses",
            composed["rootNodeId"],
            root["sourceUrl"],
            root["sourceName"],
            source_sha,
        )
    )

    bx, by, bz = board["dimensionsMm"]
    controller = {
        "id": CONTROLLER_NODE_ID,
        "parentId": ELECTRONICS_SUBSYSTEM_ID,
        "name": "Proposed Waveshare serial bus servo adapter",
        "level": "component",
        "depth": 2,
        "category": "electronics",
        "colorHex": board["colorHex"],
        "dimensionsMm": [bx, bz, by],
        "restPositionMeters": [0.015, 0.042, 0.022],
        "restRotationDeg": [180.0, -90.0, 0.0],
        "explodeDirection": [1.0, 0.0, 0.0],
        "explodeDistanceMeters": 0.045,
        "materialHint": board["materialHint"],
        "origin": board["origin"],
        "spdxLicense": board["spdxLicense"],
        "sourceUrl": board["sourceUrl"],
        "sourceName": board["sourceName"],
        "stepFixtureName": board["stepFixtureName"],
        "expectedStepSha256": board["expectedStepSha256"],
        "geometry": {"kind": "available", "role": "solid"},
        "ports": board["ports"],
        "mountingInterfaces": board["mountingInterfaces"],
        "specifications": {
            **board["specifications"],
            "electricalLayout": "Proposed Zappd palm-bay serial bus controller placement",
            "servoModel": "Feetech SCS0009",
            "engineeringValidation": "Not established by source import",
        },
    }
    nodes.append(controller)
    by_id[controller["id"]] = controller

    servo_port_layout: dict[str, tuple[list[float], list[float], list[float] | None, list[float] | None]] = {
        "thumb_inner": ([0.012, 0.004, 0.011], [0.0, 0.0, 1.0], [-0.017, 0.004, 0.002], [-1.0, 0.0, 0.0]),
        "thumb_outer": ([-0.017, 0.004, 0.004], [-1.0, 0.0, 0.0], [0.002, 0.004, -0.012], [0.0, 0.0, -1.0]),
        "index_outer": ([-0.015, -0.006, 0.0], [-1.0, 0.0, 0.0], [-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0]),
        "index_inner": ([-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0], None, None),
        "ring_outer": ([-0.015, -0.006, 0.0], [-1.0, 0.0, 0.0], [-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0]),
        "ring_inner": ([-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0], [-0.015, -0.006, 0.0], [-1.0, 0.0, 0.0]),
        "middle_outer": ([-0.015, -0.006, 0.0], [-1.0, 0.0, 0.0], [-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0]),
        "middle_inner": ([-0.015, 0.006, 0.0], [-1.0, 0.0, 0.0], None, None),
    }
    for key, (in_loc, in_exit, out_loc, out_exit) in servo_port_layout.items():
        servo = by_id[SERVO_IDS[key]]
        servo["ports"] = _servo_ports(in_loc, in_exit, out_loc, out_exit)
        servo["specifications"]["servoBusModel"] = "Feetech SCS0009 TTL"

    palm_id = "amazinghand_occ_r_wrist_interface_a91ec14549ced6cb_geom_2"
    relationships = composed["relationships"] = [
        {
            "id": "rel_amazinghand_mount_controller",
            "fromComponentId": palm_id,
            "toComponentId": CONTROLLER_NODE_ID,
            "connectionType": "assembly_mount",
            "howConnected": "Proposed placement in the open palm cavity above the wrist interface.",
            "whyConnected": "Hosts the Feetech SCS0009 TTL serial bus adapter for all eight finger servos.",
        }
    ]

    cable_specs: list[tuple[str, str, str, str, str, str, list[list[float]]]] = [
        (
            "comp_amazinghand_cable_bus1_thumb1",
            "Bus 1 controller to inner thumb servo",
            CONTROLLER_NODE_ID, "port_servo_1",
            SERVO_IDS["thumb_inner"], "port_servo_in",
            [[0.006, 0.051, 0.013], [0.006, 0.027, 0.013], [0.017, 0.027, 0.006]],
        ),
        (
            "comp_amazinghand_cable_bus1_thumb2",
            "Inner thumb to outer thumb servo daisy chain",
            SERVO_IDS["thumb_inner"], "port_servo_out",
            SERVO_IDS["thumb_outer"], "port_servo_in",
            [[-0.022, 0.0266, -0.0076], [-0.022, 0.0266, -0.017]],
        ),
        (
            "comp_amazinghand_cable_bus1_index1",
            "Outer thumb to outer index servo daisy chain",
            SERVO_IDS["thumb_outer"], "port_servo_out",
            SERVO_IDS["index_outer"], "port_servo_in",
            [[0.0028, 0.0266, -0.043], [-0.041, 0.0266, -0.043], [-0.041, 0.0694, -0.043], [-0.041, 0.0694, -0.0306]],
        ),
        (
            "comp_amazinghand_cable_bus1_index2",
            "Outer index to inner index servo daisy chain",
            SERVO_IDS["index_outer"], "port_servo_out",
            SERVO_IDS["index_inner"], "port_servo_in",
            [[-0.041, 0.0814, -0.0306], [-0.041, 0.0814, -0.0185]],
        ),
        (
            "comp_amazinghand_cable_bus2_ring1",
            "Bus 2 controller to outer ring servo",
            CONTROLLER_NODE_ID, "port_servo_2",
            SERVO_IDS["ring_outer"], "port_servo_in",
            [[0.006, 0.051, 0.026], [0.006, 0.032, 0.057], [-0.041, 0.032, 0.057], [-0.041, 0.0517, 0.0401]],
        ),
        (
            "comp_amazinghand_cable_bus2_ring2",
            "Outer ring to inner ring servo daisy chain",
            SERVO_IDS["ring_outer"], "port_servo_out",
            SERVO_IDS["ring_inner"], "port_servo_in",
            [[-0.039, 0.0637, 0.0401], [-0.039, 0.0665, 0.0284]],
        ),
        (
            "comp_amazinghand_cable_bus2_middle1",
            "Inner ring to outer middle servo daisy chain",
            SERVO_IDS["ring_inner"], "port_servo_out",
            SERVO_IDS["middle_outer"], "port_servo_in",
            [[-0.039, 0.0545, 0.0284], [-0.039, 0.0629, 0.0115]],
        ),
        (
            "comp_amazinghand_cable_bus2_middle2",
            "Outer middle to inner middle servo daisy chain",
            SERVO_IDS["middle_outer"], "port_servo_out",
            SERVO_IDS["middle_inner"], "port_servo_in",
            [[-0.039, 0.0749, 0.0115], [-0.039, 0.0761, -0.0005]],
        ),
    ]

    for cable_id, name, from_id, from_port, to_id, to_port, waypoints in cable_specs:
        rel_id = f"rel_{cable_id.removeprefix('comp_')}"
        relationships.append(
            {
                "id": rel_id,
                "fromComponentId": from_id,
                "fromPortId": from_port,
                "toComponentId": to_id,
                "toPortId": to_port,
                "connectionType": "electrical_bus",
                "howConnected": f"Proposed three-conductor SCS0009 TTL servo bus ({name.lower()}).",
                "whyConnected": f"Connects {by_id[from_id]['name']} to {by_id[to_id]['name']} on the AmazingHand serial bus.",
                "routingStyle": "filleted_polyline",
                "routingWaypointsMeters": waypoints,
                "wireBundleDiameterMm": 1.8,
            }
        )
        cable: dict[str, Any] = {
            "id": cable_id,
            "parentId": WIRING_SUBSYSTEM_ID,
            "name": name,
            "level": "component",
            "depth": 2,
            "category": "wiring",
            "colorHex": "#222428",
            "materialHint": "silicone_wire",
            "explodeDirection": [-1.0, 0.0, 0.0],
            "explodeDistanceMeters": 0.04,
            "origin": "procedural_harness",
            "spdxLicense": SOURCE_LICENSE,
            "sourceUrl": f"harness://zappd/{composed['archetypeId']}/{rel_id}",
            "sourceName": "Zappd AmazingHand inspection wiring overlay",
            "stepFixtureName": f"{cable_id}.step",
            "geometry": {"kind": "available", "role": "solid"},
            "specifications": {
                "relationshipId": rel_id,
                "fromConnectorClearanceMm": 1.0,
                "toConnectorClearanceMm": 1.0,
                "electricalLayout": "Proposed unverified SCS0009 serial bus routing",
                "engineeringValidation": "Not established by source import",
            },
        }
        nodes.append(cable)
        by_id[cable_id] = cable
        resolved = route_harness_for_node(cable, composed, cache_dir)
        cable.update(
            expectedStepSha256=resolved["sha256"],
            restPositionMeters=resolved["restPositionMeters"],
            dimensionsMm=resolved["dimensionsMm"],
        )

    return composed
