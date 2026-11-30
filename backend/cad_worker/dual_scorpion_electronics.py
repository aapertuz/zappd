from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

from cable_router import route_harness_for_node
from catalog_ingestor import REPO_COTS_LIBRARY_DIR, read_step_digest
from cots_catalog import get_cots_part


OVERLAY_PATH = (
    Path(__file__).resolve().parents[2]
    / "src/shared/domain/catalog/sources/dual_scorpion_follower_electronics.json"
)
SIDES = {"left": -1, "right": 1}
BUS_PORT = "port_servo_bus"
SERVO_IN = "port_servo_bus_in"
SERVO_OUT = "port_servo_bus_out"
ELECTRICAL_LIMITS = (
    "Installed controller revision and power supply are undocumented for the follower.",
    "Servo load, current capacity, connector locations, and cable routing are unverified.",
)


def prepare_controller_fixtures(spec: dict, cache_dir: Path) -> None:
    from build_cots_library import build_pinned_board_fixture

    fixtures = {
        node["stepFixtureName"]: node["expectedStepSha256"]
        for node in spec["nodes"]
        if node["origin"] == "kicad_pcb_step"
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


def mirror_x(vector: list[float], sign: int) -> list[float]:
    x, y, z = vector
    return [sign * x, y, z]


def proposed_part(part_id: str, name: str, parent: dict, **fields: Any) -> dict:
    return {
        "id": part_id,
        "name": name,
        "parentId": parent["id"],
        "level": "component",
        "depth": parent["depth"] + 1,
        "explodeDirection": [0, 0, 1],
        "explodeDistanceMeters": 0.04,
        "geometry": {"kind": "available", "role": "solid"},
        **fields,
    }


def servo_ports(placement: dict, voltage: float, has_output: bool) -> list[dict]:
    center = placement["localCenterMeters"]
    separation = placement["portSeparationMeters"]
    return [
        {
            "portId": port_id,
            "label": label,
            "connectorType": "Proposed 3-pin TTL servo connection",
            "busKind": "ttl_serial",
            "role": "bidirectional",
            "nominalVoltageV": voltage,
            "localPositionMeters": [
                round(value + direction * distance / 2, 6)
                for value, distance in zip(center, separation, strict=True)
            ],
            "exitDirection": placement["exitDirection"],
        }
        for port_id, label, direction in (
            (SERVO_IN, "Proposed incoming servo bus", 1),
            (SERVO_OUT, "Proposed outgoing servo bus", -1),
        )
        if port_id == SERVO_IN or has_output
    ]


def apply_follower_electronics(spec: dict, cache_dir: Path) -> dict:
    overlay = json.loads(OVERLAY_PATH.read_text(encoding="utf-8"))
    board = get_cots_part(overlay["controllerCotsId"])
    if board is None:
        raise ValueError(f"Missing controller in the COTS catalog: {overlay['controllerCotsId']}")
    composed = deepcopy(spec)
    nodes = composed["nodes"]
    by_id = {node["id"]: node for node in nodes}
    circuit = composed["followerCircuit"]
    servos = circuit["servos"]
    circuit["proposedLayout"] = {
        "controllerComponentIds": {},
        "controllerReferenceUrl": overlay["controllerReferenceUrl"],
    }
    voltage = circuit["nominalServoVoltageV"]
    relationships = composed["relationships"]
    controller_bus = next(port for port in board["ports"] if port["portId"] == BUS_PORT)
    for side, sign in SIDES.items():
        parent = by_id[circuit["controllerArmIds"][side]]
        controller_id = f"dual_scorpion_{side}_follower_controller"
        controller_position = mirror_x(overlay["controllerPositionMeters"], sign)
        mount_id = overlay["controllerMountComponentIds"][side]
        circuit["proposedLayout"]["controllerComponentIds"][side] = controller_id
        x, y, z = board["dimensionsMm"]
        nodes.append(proposed_part(
            controller_id, f"Proposed {side} follower controller", parent,
            category="electronics",
            origin=board["origin"],
            sourceUrl=board["sourceUrl"],
            sourceName=board["sourceName"],
            spdxLicense=board["spdxLicense"],
            stepFixtureName=board["stepFixtureName"],
            expectedStepSha256=board["expectedStepSha256"],
            colorHex=board["colorHex"],
            materialHint=board["materialHint"],
            dimensionsMm=[x, z, y],
            restPositionMeters=controller_position,
            ports=board["ports"],
            mountingInterfaces=board["mountingInterfaces"],
            specifications={
                **board["specifications"],
                "electricalLayout": "Proposed Zappd reference placement",
                "servoRailTargetV": voltage,
                "controllerRating": "Unverified",
                "pcbFunction": "Mechanical layout only. Netlist and power distribution are unspecified.",
            },
        ))
        relationships.append({
            "id": f"rel_{controller_id}_placement",
            "fromComponentId": mount_id,
            "toComponentId": controller_id,
            "connectionType": "assembly_mount",
            "howConnected": "Proposed placement at the front of the shoulder bracket. Attachment is unspecified.",
            "whyConnected": "Shows where a dedicated follower controller could sit.",
        })

        from_id, from_port = controller_id, BUS_PORT
        for index, (servo, placement, waypoints) in enumerate(
            zip(servos, overlay["servoPorts"], overlay["routesToServoMeters"], strict=True)
        ):
            to_id = servo[side]["motorCaseComponentId"]
            motor = by_id[to_id]
            motor["ports"] = servo_ports(placement, voltage, index < len(servos) - 1)
            motor["specifications"].update(
                servoBusAddress=servo["busId"],
                servoPortPlacement="Proposed connector positions at the exterior of the motor mount",
            )
            cable_id = f"dual_scorpion_{side}_bus_to_servo_{servo['busId']}"
            relationship_id = f"rel_{cable_id}"
            servo[side]["incomingCableComponentId"] = cable_id
            routing_waypoints = [mirror_x(point, sign) for point in waypoints]
            if from_id == controller_id:
                routing_waypoints.insert(0, [
                    position + anchor + direction * overlay["controllerExitLeadMeters"]
                    for position, anchor, direction in zip(
                        controller_position, controller_bus["localPositionMeters"],
                        controller_bus["exitDirection"], strict=True,
                    )
                ])
            relationships.append({
                "id": relationship_id,
                "fromComponentId": from_id,
                "fromPortId": from_port,
                "toComponentId": to_id,
                "toPortId": SERVO_IN,
                "connectionType": "electrical_bus",
                "howConnected": "Proposed three-conductor route for servo power, ground, and TTL data.",
                "whyConnected": f"Carries the {side} bus to {servo['driverName']} at address {servo['busId']}.",
                "routingStyle": "filleted_polyline",
                "routingWaypointsMeters": routing_waypoints,
                "wireBundleDiameterMm": overlay["wireBundleDiameterMm"],
            })
            cable = proposed_part(
                cable_id, f"Proposed {side} bus cable to ID {servo['busId']}", parent,
                category="wiring",
                origin="procedural_harness",
                sourceUrl=f"harness://zappd/{spec['archetypeId']}/{relationship_id}",
                sourceName="Zappd proposed Dual Scorpion follower routing",
                spdxLicense="Apache-2.0",
                stepFixtureName=f"{cable_id}.step",
                colorHex="#f4c452",
                materialHint="silicone_wire",
                explodeDirection=[sign, 0, 0],
                specifications={
                    "relationshipId": relationship_id,
                    "electricalLayout": "Proposed unverified cable route",
                    "toServoAddress": servo["busId"],
                    "conductorCount": 3,
                },
            )
            nodes.append(cable)
            resolved = route_harness_for_node(cable, composed, cache_dir)
            cable.update(
                expectedStepSha256=resolved["sha256"],
                restPositionMeters=resolved["restPositionMeters"],
                dimensionsMm=resolved["dimensionsMm"],
            )
            from_id, from_port = to_id, SERVO_OUT
    return composed
