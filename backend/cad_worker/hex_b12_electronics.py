from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

from cable_router import route_harness_for_node
from catalog_ingestor import REPO_COTS_LIBRARY_DIR, read_step_digest
from cots_catalog import get_cots_part


REPO_ROOT = Path(__file__).resolve().parents[2]
ELECTRONICS_SUBSYSTEM_ID = "sub_hex_b12_electronics"
WIRING_SUBSYSTEM_ID = "sub_hex_b12_wiring"
SOURCE_LICENSE = "MIT"
ELECTRICAL_LIMITS = (
    "Proposed upper-bay power distribution, IMU placement, and routed harnesses are visual inspection references.",
    "Servo peak current, wire gauges, connector mating, and electrical safety remain unverified.",
)

SHELL_NAMES = frozenset({
    "top:1",
    "top plate:1",
    "bottom:1",
    "side plate:1",
    "side plate_MIR:1",
    "face:1",
    "back plate:2",
    "v acrylic bottom plate:1",
    "acrylic bottom:1",
})


def prepare_hex_b12_board_fixtures(spec: dict[str, Any], cache_dir: Path) -> None:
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


def _port(
    port_id: str,
    label: str,
    connector_type: str,
    bus_kind: str,
    role: str,
    nominal_v: float,
    local_pos: list[float],
    exit_dir: list[float],
    wire_colors: list[str] | None = None,
) -> dict[str, Any]:
    data: dict[str, Any] = {
        "portId": port_id,
        "label": label,
        "connectorType": connector_type,
        "busKind": bus_kind,
        "role": role,
        "nominalVoltageV": nominal_v,
        "localPositionMeters": local_pos,
        "exitDirection": exit_dir,
    }
    if wire_colors is not None:
        data["wireColorsHex"] = wire_colors
    return data


def _subsystem_node(node_id: str, name: str, root_id: str, source_url: str, source_name: str, source_sha: str) -> dict[str, Any]:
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
        "explodeDirection": [0.0, 1.0, 0.0],
        "explodeDistanceMeters": 0.04,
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


def _board_node(
    node_id: str,
    name: str,
    cots_id: str,
    rest_pos: list[float],
    rest_rot: list[float] | None,
    explode_dir: list[float],
) -> dict[str, Any]:
    board = get_cots_part(cots_id)
    if board is None:
        raise ValueError(f"Missing COTS part {cots_id}")
    x, y, z = board["dimensionsMm"]
    node: dict[str, Any] = {
        "id": node_id,
        "parentId": ELECTRONICS_SUBSYSTEM_ID,
        "name": name,
        "level": "component",
        "depth": 2,
        "category": "electronics",
        "colorHex": board["colorHex"],
        "dimensionsMm": [x, z, y],
        "restPositionMeters": rest_pos,
        "explodeDirection": explode_dir,
        "explodeDistanceMeters": 0.055,
        "materialHint": board["materialHint"],
        "enclosureRole": "internal",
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
            "electricalLayout": "Proposed Zappd internal bay placement",
            "engineeringValidation": "Not established by source import",
        },
    }
    if rest_rot is not None:
        node["restRotationDeg"] = rest_rot
    return node


def apply_hex_b12_electronics(spec: dict[str, Any], cache_dir: Path) -> dict[str, Any]:
    composed = deepcopy(spec)
    nodes = composed["nodes"] = [
        node for node in composed["nodes"]
        if node["id"] not in {ELECTRONICS_SUBSYSTEM_ID, WIRING_SUBSYSTEM_ID}
        and node["parentId"] not in {ELECTRONICS_SUBSYSTEM_ID, WIRING_SUBSYSTEM_ID}
    ]
    by_name = {node["name"]: node for node in nodes if node["level"] == "component"}
    root = next(node for node in nodes if node["id"] == composed["rootNodeId"])
    source_sha = root["specifications"]["sourceSha256"]

    for node in nodes:
        if node["level"] != "component":
            continue
        if node["name"] in SHELL_NAMES:
            node["enclosureRole"] = "shell"
        elif node["category"] in {"electronics", "power"}:
            node["enclosureRole"] = "internal"

    dc_colors = ["#cc2929", "#222428"]
    i2c_colors = ["#cc2929", "#222428", "#3b82f6"]
    pwm_colors = ["#cc2929", "#222428", "#f4c452"]

    source_ports: dict[str, list[dict[str, Any]]] = {
        "10A fuse:1": [
            _port("port_in", "12V battery feed in", "Inline blade terminal", "dc_power", "sink", 12.0, [0.0, 0.011, 0.0], [0.0, 1.0, 0.0], dc_colors),
            _port("port_out", "Fused 12V output", "Inline blade terminal", "dc_power", "source", 12.0, [0.015, 0.011, 0.0], [0.0, 1.0, 0.0], dc_colors),
        ],
        "Relay - 2 Channel - 2PH6309:1": [
            _port("port_dc_in", "Fused 12V input", "Screw terminal", "dc_power", "sink", 12.0, [0.017, 0.0105, 0.023], [0.0, 1.0, 0.0], dc_colors),
            _port("port_ubec_1", "Switched 12V to UBEC 1", "Screw terminal", "dc_power", "source", 12.0, [0.012, -0.005, -0.026], [0.0, 0.0, -1.0], dc_colors),
            _port("port_ubec_2", "Switched 12V to UBEC 2", "Screw terminal", "dc_power", "source", 12.0, [0.017, 0.0105, 0.016], [0.0, 1.0, 0.0], dc_colors),
            _port("port_ubec_3", "Switched 12V to UBEC 3", "Screw terminal", "dc_power", "source", 12.0, [0.012, 0.0105, -0.021], [0.0, 1.0, 0.0], dc_colors),
        ],
        "UBEC:1": [
            _port("port_dc_in", "12V UBEC 1 input", "2-pin power lead", "dc_power", "sink", 12.0, [-0.005, 0.0, -0.0215], [0.0, 0.0, -1.0], dc_colors),
            _port("port_6v_out", "6V servo rail output", "2-pin power lead", "dc_power", "source", 6.0, [0.006, 0.0, -0.0215], [0.0, 0.0, -1.0], dc_colors),
        ],
        "UBEC:2": [
            _port("port_dc_in", "12V UBEC 2 input", "2-pin power lead", "dc_power", "sink", 12.0, [0.0, 0.0, 0.0215], [0.0, 0.0, 1.0], dc_colors),
            _port("port_6v_out", "6V servo rail output", "2-pin power lead", "dc_power", "source", 6.0, [0.0115, 0.0, 0.019], [1.0, 0.0, 0.0], dc_colors),
        ],
        "UBEC:3": [
            _port("port_dc_in", "12V UBEC 3 input", "2-pin power lead", "dc_power", "sink", 12.0, [0.0, 0.0, -0.0215], [0.0, 0.0, -1.0], dc_colors),
            _port("port_5v_out", "5V logic rail output", "2-pin power lead", "dc_power", "source", 5.0, [0.0115, 0.0, 0.0], [1.0, 0.0, 0.0], dc_colors),
        ],
        "Arduino Nano v1:1": [
            _port("port_5v_in", "5V logic power input", "Header pins", "dc_power", "sink", 5.0, [0.0, 0.0095, 0.005], [0.0, 1.0, 0.0], dc_colors),
            _port("port_i2c_pca1", "I2C bus to left PCA9685", "4-pin header", "i2c_spi_uart", "bidirectional", 5.0, [0.0, 0.0095, -0.018], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_i2c_pca2", "I2C bus to right PCA9685", "4-pin header", "i2c_spi_uart", "bidirectional", 5.0, [0.0, 0.0095, 0.018], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_i2c_imu", "I2C bus to 9-DOF IMU", "4-pin header", "i2c_spi_uart", "bidirectional", 3.3, [0.0, 0.0095, -0.004], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_spi_rf", "SPI bus to NRF24L01", "6-pin header", "i2c_spi_uart", "bidirectional", 3.3, [0.002, 0.0095, 0.004], [0.0, 1.0, 0.0], i2c_colors),
        ],
        "PCA:1": [
            _port("port_v_plus", "6V servo bus input", "Screw terminal", "dc_power", "sink", 6.0, [-0.028, 0.005, -0.004], [0.0, 1.0, 0.0], dc_colors),
            _port("port_i2c_in", "I2C control input", "6-pin header", "i2c_spi_uart", "bidirectional", 5.0, [-0.018, 0.005, 0.002], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_leg_4", "Rear-left leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [-0.018, 0.005, -0.010], [0.0, 1.0, 0.0], pwm_colors),
            _port("port_leg_5", "Mid-left leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [0.0, 0.005, -0.010], [0.0, 1.0, 0.0], pwm_colors),
            _port("port_leg_6", "Front-left leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [0.018, 0.005, -0.010], [0.0, 1.0, 0.0], pwm_colors),
        ],
        "PCA:2": [
            _port("port_v_plus", "6V servo bus input", "Screw terminal", "dc_power", "sink", 6.0, [-0.032, 0.0045, 0.004], [-1.0, 0.0, 0.0], dc_colors),
            _port("port_i2c_in", "I2C control input", "6-pin header", "i2c_spi_uart", "bidirectional", 5.0, [-0.018, 0.005, -0.002], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_leg_7", "Front-right leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [0.018, 0.005, 0.010], [0.0, 1.0, 0.0], pwm_colors),
            _port("port_leg_8", "Mid-right leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [0.0, 0.005, 0.010], [0.0, 1.0, 0.0], pwm_colors),
            _port("port_leg_9", "Rear-right leg PWM bundle", "3x3-pin PWM", "pwm_signal", "source", 6.0, [-0.018, 0.005, 0.010], [0.0, 1.0, 0.0], pwm_colors),
        ],
        "NRFL24L01_Power_Board_asm:1": [
            _port("port_spi_in", "SPI interface from Nano", "8-pin header", "i2c_spi_uart", "bidirectional", 3.3, [-0.008, 0.007, 0.0], [0.0, 1.0, 0.0], i2c_colors),
            _port("port_rf_out", "3.3V RF socket to radio", "2x4-pin header", "i2c_spi_uart", "bidirectional", 3.3, [-0.005, 0.007, 0.006], [0.0, 1.0, 0.0], i2c_colors),
        ],
        "NRF24L01L+Antenna:1": [
            _port("port_rf_in", "SPI and 3.3V radio input", "2x4-pin header", "i2c_spi_uart", "bidirectional", 3.3, [-0.012, -0.050, 0.008], [0.0, 0.0, 1.0], i2c_colors),
        ],
        "Baterijas testeris:2": [
            _port("port_sense_in", "Battery voltage sense", "JST-XH balance tap", "dc_power", "sink", 12.0, [-0.005, 0.007, 0.0], [0.0, 1.0, 0.0], dc_colors),
        ],
        "LEG_left:4": [
            _port("port_pwm_in", "Rear-left 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [0.064, -0.022, 0.052], [1.0, 0.0, 1.0], pwm_colors),
        ],
        "LEG_left:5": [
            _port("port_pwm_in", "Mid-left 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [0.0, -0.023, 0.0845], [0.0, 0.0, 1.0], pwm_colors),
        ],
        "LEG_left:6": [
            _port("port_pwm_in", "Front-left 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [-0.064, -0.017, 0.052], [-1.0, 0.0, 1.0], pwm_colors),
        ],
        "LEG_left:7": [
            _port("port_pwm_in", "Front-right 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [-0.064, -0.019, -0.052], [-1.0, 0.0, -1.0], pwm_colors),
        ],
        "LEG_left:8": [
            _port("port_pwm_in", "Mid-right 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [0.0, -0.025, -0.0845], [0.0, 0.0, -1.0], pwm_colors),
        ],
        "LEG_left:9": [
            _port("port_pwm_in", "Rear-right 3-servo PWM input", "3-pin servo lead", "pwm_signal", "sink", 6.0, [0.064, -0.024, -0.052], [1.0, 0.0, -1.0], pwm_colors),
        ],
    }

    for part_name, ports in source_ports.items():
        if part_name in by_name:
            by_name[part_name]["ports"] = ports

    nodes.append(_subsystem_node(ELECTRONICS_SUBSYSTEM_ID, "Upper-bay electronics", composed["rootNodeId"], root["sourceUrl"], root["sourceName"], source_sha))
    nodes.append(_subsystem_node(WIRING_SUBSYSTEM_ID, "Internal wiring harnesses", composed["rootNodeId"], root["sourceUrl"], root["sourceName"], source_sha))

    pdb_node = _board_node(
        "comp_hex_b12_power_dist",
        "Proposed 12V power distribution board",
        "kicad_poppy_power_dist",
        [-0.025, 0.025, 0.0],
        [-90.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
    )
    imu_node = _board_node(
        "comp_hex_b12_imu",
        "Proposed 9-DOF navigation IMU",
        "kicad_nav_imu",
        [0.020, 0.022, 0.0],
        [180.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
    )
    nodes.extend((pdb_node, imu_node))

    by_id = {node["id"]: node for node in nodes}
    id_of = {node["name"]: node["id"] for node in nodes if node["level"] == "component"}

    relationships = composed["relationships"] = [
        {
            "id": "rel_hex_b12_mount_pdb",
            "fromComponentId": id_of["top:1"],
            "toComponentId": pdb_node["id"],
            "connectionType": "assembly_mount",
            "howConnected": "Proposed placement inside the upper body bay.",
            "whyConnected": "Distributes primary DC power to the lower fuse, relay, and battery monitor.",
        },
        {
            "id": "rel_hex_b12_mount_imu",
            "fromComponentId": id_of["top:1"],
            "toComponentId": imu_node["id"],
            "connectionType": "assembly_mount",
            "howConnected": "Proposed placement inside the upper body bay forward of power distribution.",
            "whyConnected": "Provides body pitch/roll attitude sensing for hexapod gait balance.",
        },
    ]

    cable_specs: list[tuple[str, str, str, str, str, str, str, float, list[list[float]]]] = [
        (
            "comp_hex_b12_cable_pdb_fuse",
            "Main power to 10A fuse harness",
            pdb_node["id"], "port_upper_smps",
            id_of["10A fuse:1"], "port_in",
            "power_bus", 1.8,
            [[-0.039, 0.014, 0.007], [-0.062, 0.014, 0.007], [-0.062, 0.010, 0.007], [-0.068, 0.006, 0.007], [-0.068, 0.006, 0.027], [-0.052, 0.006, 0.027]],
        ),
        (
            "comp_hex_b12_cable_pdb_tester",
            "Battery voltage monitor lead",
            pdb_node["id"], "port_lower_smps",
            id_of["Baterijas testeris:2"], "port_sense_in",
            "power_bus", 1.8,
            [[-0.025, 0.014, 0.007], [-0.0576, 0.014, -0.0015]],
        ),
        (
            "comp_hex_b12_cable_fuse_relay",
            "Fused 12V feed to relay",
            id_of["10A fuse:1"], "port_out",
            id_of["Relay - 2 Channel - 2PH6309:1"], "port_dc_in",
            "power_bus", 1.8,
            [[-0.0369, 0.003, 0.027], [-0.0368, 0.003, 0.0185]],
        ),
        (
            "comp_hex_b12_cable_relay_ubec1",
            "Relay to UBEC 1 power lead",
            id_of["Relay - 2 Channel - 2PH6309:1"], "port_ubec_1",
            id_of["UBEC:1"], "port_dc_in",
            "power_bus", 1.8,
            [[-0.042, -0.0186, -0.036], [-0.028, -0.0186, -0.036]],
        ),
        (
            "comp_hex_b12_cable_relay_ubec2",
            "Relay to UBEC 2 power lead",
            id_of["Relay - 2 Channel - 2PH6309:1"], "port_ubec_2",
            id_of["UBEC:2"], "port_dc_in",
            "power_bus", 1.8,
            [[-0.0368, 0.0085, 0.0116], [-0.0368, 0.0085, 0.032], [-0.023, 0.0085, 0.032], [-0.023, -0.008, 0.032]],
        ),
        (
            "comp_hex_b12_cable_relay_ubec3",
            "Relay to UBEC 3 power lead",
            id_of["Relay - 2 Channel - 2PH6309:1"], "port_ubec_3",
            id_of["UBEC:3"], "port_dc_in",
            "power_bus", 1.8,
            [[-0.042, 0.004, -0.025], [-0.023, 0.004, -0.028]],
        ),
        (
            "comp_hex_b12_cable_ubec1_pca1",
            "UBEC 1 to left PCA9685 6V rail",
            id_of["UBEC:1"], "port_6v_out",
            id_of["PCA:1"], "port_v_plus",
            "power_bus", 1.8,
            [[-0.017, -0.0186, -0.035], [0.0105, -0.0186, -0.035], [0.0105, -0.008, -0.035], [0.0105, -0.008, -0.0263]],
        ),
        (
            "comp_hex_b12_cable_ubec2_pca2",
            "UBEC 2 to right PCA9685 6V rail",
            id_of["UBEC:2"], "port_6v_out",
            id_of["PCA:2"], "port_v_plus",
            "power_bus", 2.0,
            [[-0.006, -0.008, 0.026], [0.002, -0.013, 0.026]],
        ),
        (
            "comp_hex_b12_cable_ubec3_nano",
            "UBEC 3 to Arduino Nano 5V rail",
            id_of["UBEC:3"], "port_5v_out",
            id_of["Arduino Nano v1:1"], "port_5v_in",
            "power_bus", 1.8,
            [[-0.0026, 0.002, 0.0005]],
        ),
        (
            "comp_hex_b12_cable_nano_pca1",
            "Arduino Nano to left PCA9685 I2C bus",
            id_of["Arduino Nano v1:1"], "port_i2c_pca1",
            id_of["PCA:1"], "port_i2c_in",
            "electrical_bus", 1.8,
            [[-0.0026, -0.004, -0.0225], [0.0205, -0.004, -0.0203]],
        ),
        (
            "comp_hex_b12_cable_nano_pca2",
            "Arduino Nano to right PCA9685 I2C bus",
            id_of["Arduino Nano v1:1"], "port_i2c_pca2",
            id_of["PCA:2"], "port_i2c_in",
            "electrical_bus", 1.8,
            [[-0.0026, -0.004, 0.0135], [0.0205, -0.004, 0.0204]],
        ),
        (
            "comp_hex_b12_cable_nano_imu",
            "Arduino Nano to 9-DOF IMU I2C bus",
            id_of["Arduino Nano v1:1"], "port_i2c_imu",
            imu_node["id"], "port_sensor_bus",
            "electrical_bus", 1.8,
            [[-0.0026, 0.002, -0.0085], [0.010, 0.002, -0.004], [0.010, 0.014, 0.0], [0.0245, 0.014, 0.0]],
        ),
        (
            "comp_hex_b12_cable_nano_rf",
            "Arduino Nano to NRF24L01 SPI bus",
            id_of["Arduino Nano v1:1"], "port_spi_rf",
            id_of["NRFL24L01_Power_Board_asm:1"], "port_spi_in",
            "electrical_bus", 1.8,
            [[-0.0005, -0.003, -0.0005], [0.017, -0.003, -0.0001]],
        ),
        (
            "comp_hex_b12_cable_rf_radio",
            "NRF24L01 power adapter to radio transceiver",
            id_of["NRFL24L01_Power_Board_asm:1"], "port_rf_out",
            id_of["NRF24L01L+Antenna:1"], "port_rf_in",
            "electrical_bus", 1.8,
            [[0.020, -0.002, 0.006], [0.038, -0.002, 0.014], [0.038, -0.0076, 0.014]],
        ),
        (
            "comp_hex_b12_cable_leg_l1",
            "Left PCA9685 to rear-left leg servo harness",
            id_of["PCA:1"], "port_leg_4",
            id_of["LEG_left:4"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0206, 0.005, -0.0323],
                [0.008, 0.005, -0.0323],
                [0.008, 0.005, -0.0055],
                [0.008, 0.015, -0.0055],
                [0.008, 0.015, -0.018],
                [-0.095, 0.015, -0.018],
                [-0.095, -0.0247, -0.018],
                [-0.095, -0.0247, -0.042],
                [-0.074, -0.0247, -0.042],
                [-0.074, -0.0247, -0.055],
            ],
        ),
        (
            "comp_hex_b12_cable_leg_l2",
            "Left PCA9685 to mid-left leg servo harness",
            id_of["PCA:1"], "port_leg_5",
            id_of["LEG_left:5"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0386, 0.001, -0.0323],
                [0.008, 0.001, -0.0323],
                [0.008, 0.001, -0.011],
                [0.008, 0.018, -0.011],
                [0.008, 0.018, -0.018],
                [-0.099, 0.018, -0.018],
                [-0.099, -0.028, -0.018],
                [-0.099, -0.028, -0.038],
                [-0.070, -0.028, -0.038],
                [-0.070, -0.028, -0.056],
                [0.0019, -0.028, -0.056],
            ],
        ),
        (
            "comp_hex_b12_cable_leg_l3",
            "Left PCA9685 to front-left leg servo harness",
            id_of["PCA:1"], "port_leg_6",
            id_of["LEG_left:6"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0566, 0.004, -0.0323],
                [0.048, 0.004, -0.0323],
                [0.048, 0.004, -0.0115],
                [0.048, 0.021, -0.0115],
                [0.048, 0.021, -0.018],
                [-0.103, 0.021, -0.018],
                [-0.103, -0.0355, -0.018],
                [-0.103, -0.0355, -0.034],
                [-0.066, -0.0355, -0.034],
                [-0.066, -0.0355, -0.061],
                [0.076, -0.0355, -0.061],
                [0.076, -0.0197, -0.061],
            ],
        ),
        (
            "comp_hex_b12_cable_leg_r1",
            "Right PCA9685 to front-right leg servo harness",
            id_of["PCA:2"], "port_leg_7",
            id_of["LEG_left:7"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0566, 0.004, 0.0324],
                [0.048, 0.004, 0.0324],
                [0.048, 0.004, 0.0115],
                [0.048, 0.021, 0.0115],
                [0.048, 0.021, 0.018],
                [-0.103, 0.021, 0.018],
                [-0.103, -0.0355, 0.018],
                [-0.103, -0.0355, 0.034],
                [-0.066, -0.0355, 0.034],
                [-0.066, -0.0355, 0.061],
                [0.076, -0.0355, 0.061],
                [0.076, -0.0199, 0.061],
            ],
        ),
        (
            "comp_hex_b12_cable_leg_r2",
            "Right PCA9685 to mid-right leg servo harness",
            id_of["PCA:2"], "port_leg_8",
            id_of["LEG_left:8"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0386, 0.001, 0.0324],
                [0.008, 0.001, 0.0324],
                [0.008, 0.001, 0.011],
                [0.008, 0.018, 0.011],
                [0.008, 0.018, 0.018],
                [-0.099, 0.018, 0.018],
                [-0.099, -0.028, 0.018],
                [-0.099, -0.028, 0.038],
                [-0.070, -0.028, 0.038],
                [-0.070, -0.028, 0.056],
                [-0.0003, -0.028, 0.056],
            ],
        ),
        (
            "comp_hex_b12_cable_leg_r3",
            "Right PCA9685 to rear-right leg servo harness",
            id_of["PCA:2"], "port_leg_9",
            id_of["LEG_left:9"], "port_pwm_in",
            "electrical_bus", 1.8,
            [
                [0.0206, 0.005, 0.0324],
                [0.008, 0.005, 0.0324],
                [0.008, 0.005, 0.0055],
                [0.008, 0.015, 0.0055],
                [0.008, 0.015, 0.018],
                [-0.095, 0.015, 0.018],
                [-0.095, -0.0249, 0.018],
                [-0.095, -0.0249, 0.042],
                [-0.074, -0.0249, 0.042],
                [-0.074, -0.0249, 0.055],
            ],
        ),
    ]

    for cable_id, name, from_id, from_port, to_id, to_port, conn_type, diameter_mm, waypoints in cable_specs:
        rel_id = f"rel_{cable_id.removeprefix('comp_')}"
        relationships.append({
            "id": rel_id,
            "fromComponentId": from_id,
            "fromPortId": from_port,
            "toComponentId": to_id,
            "toPortId": to_port,
            "connectionType": conn_type,
            "howConnected": f"Proposed routed multi-conductor harness ({name.lower()}).",
            "whyConnected": f"Connects {by_id[from_id]['name']} to {by_id[to_id]['name']} inside the HEX-B12 inspection model.",
            "routingStyle": "filleted_polyline",
            "routingWaypointsMeters": waypoints,
            "wireBundleDiameterMm": diameter_mm,
        })
        cable = {
            "id": cable_id,
            "parentId": WIRING_SUBSYSTEM_ID,
            "name": name,
            "level": "component",
            "depth": 2,
            "category": "wiring",
            "colorHex": "#222428",
            "materialHint": "silicone_wire",
            "enclosureRole": "internal",
            "explodeDirection": [0.0, 1.0, 0.0],
            "explodeDistanceMeters": 0.045,
            "origin": "procedural_harness",
            "spdxLicense": SOURCE_LICENSE,
            "sourceUrl": f"harness://zappd/{composed['archetypeId']}/{rel_id}",
            "sourceName": "Zappd HEX-B12 inspection wiring overlay",
            "stepFixtureName": f"{cable_id}.step",
            "geometry": {"kind": "available", "role": "solid"},
            "specifications": {
                "relationshipId": rel_id,
                "fromConnectorClearanceMm": 1.2,
                "toConnectorClearanceMm": 1.2,
                "electricalLayout": "Proposed unverified inspection routing",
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
