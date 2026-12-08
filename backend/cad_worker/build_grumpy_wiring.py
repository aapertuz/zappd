from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from pathlib import Path

from OCP.APIHeaderSection import APIHeaderSection_MakeHeader
from OCP.BRep import BRep_Builder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepBuilderAPI import (
    BRepBuilderAPI_MakeEdge,
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakeWire,
)
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepOffsetAPI import BRepOffsetAPI_MakePipe
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.GC import GC_MakeArcOfCircle
from OCP.gp import gp_Ax2, gp_Circ, gp_Dir, gp_Pnt, gp_Vec
from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString, TCollection_HAsciiString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Compound, TopoDS_Shape
from OCP.XCAFDoc import XCAFDoc_ColorGen, XCAFDoc_DocumentTool

from build_grumpy_uno import GLYPHS, UNO_PINS, USB_CENTER_Y
from catalog_ingestor import read_xcaf_document, stabilize_step_presentation, xcaf_shape
from geometry_pipeline import shape_bounds_mm, translate_shape_mm

Point = tuple[float, float, float]
ColoredPart = tuple[TopoDS_Shape, str]

FIXTURE_DIR = Path(__file__).resolve().parent / "fixtures/grumpy_desk_pet_v2"
CATALOG_PATH = Path(__file__).resolve().parents[2] / "src/shared/domain/catalog/assemblies/grumpy_desk_pet_v2.json"

BREADBOARD_X0 = -28.0
BREADBOARD_X1 = 27.0
BREADBOARD_Y0 = 29.0
BREADBOARD_Y1 = 111.0
BREADBOARD_Z0 = 3.2
BREADBOARD_Z1 = 11.2
BREADBOARD_HOLE_BOTTOM = 10.35
BREADBOARD_HOLE_SIZE = 1.20
BREADBOARD_PITCH = 2.54
BREADBOARD_ROW1_Y = 32.0

BREADBOARD_COLUMNS: dict[str, float] = {
    "a": -14.00,
    "b": -11.46,
    "c": -8.92,
    "d": -6.38,
    "e": -3.84,
    "f": 3.84,
    "g": 6.38,
    "h": 8.92,
    "i": 11.46,
    "j": 14.00,
}

EXTRA_GLYPHS: dict[str, tuple[str, ...]] = {
    **GLYPHS,
    "2": ("111", "001", "111", "100", "111"),
    "B": ("110", "101", "110", "101", "110"),
    "C": ("111", "100", "100", "100", "111"),
    "E": ("111", "100", "110", "100", "111"),
    "F": ("111", "100", "110", "100", "100"),
    "H": ("101", "101", "111", "101", "101"),
    "J": ("001", "001", "001", "101", "111"),
    "+": ("000", "010", "111", "010", "000"),
    "-": ("000", "000", "111", "000", "000"),
}


def breadboard_hole(column: str, row: int) -> Point:
    return (
        BREADBOARD_COLUMNS[column.lower()],
        round(BREADBOARD_ROW1_Y + (row - 1) * BREADBOARD_PITCH, 4),
        BREADBOARD_HOLE_BOTTOM,
    )


def box(x: float, y: float, z: float, dx: float, dy: float, dz: float) -> TopoDS_Shape:
    return BRepPrimAPI_MakeBox(gp_Pnt(x, y, z), dx, dy, dz).Shape()


def breadboard_text(text: str, center_x: float, center_y: float, pitch: float, color: str) -> list[ColoredPart]:
    total_cols = sum(len(EXTRA_GLYPHS[ch][0]) + 1 for ch in text) - 1
    x = center_x - (total_cols * pitch) / 2
    top_y = center_y + 2.5 * pitch
    parts: list[ColoredPart] = []
    for ch in text:
        glyph = EXTRA_GLYPHS[ch]
        for row_idx, row in enumerate(glyph):
            for col_idx, pixel in enumerate(row):
                if pixel == "1":
                    parts.append(
                        (
                            box(
                                x + col_idx * pitch,
                                top_y - (row_idx + 1) * pitch,
                                BREADBOARD_Z1,
                                pitch,
                                pitch,
                                0.04,
                            ),
                            color,
                        )
                    )
        x += (len(glyph[0]) + 1) * pitch
    return parts


def build_breadboard() -> list[ColoredPart]:
    body = box(
        BREADBOARD_X0,
        BREADBOARD_Y0,
        BREADBOARD_Z0,
        BREADBOARD_X1 - BREADBOARD_X0,
        BREADBOARD_Y1 - BREADBOARD_Y0,
        BREADBOARD_Z1 - BREADBOARD_Z0,
    )
    builder = BRep_Builder()
    cutters = TopoDS_Compound()
    builder.MakeCompound(cutters)

    trench = box(-1.5, BREADBOARD_Y0, BREADBOARD_Z1 - 0.6, 3.0, BREADBOARD_Y1 - BREADBOARD_Y0, 0.7)
    builder.Add(cutters, trench)

    contact_plates: list[ColoredPart] = []
    half = BREADBOARD_HOLE_SIZE / 2
    hole_depth = BREADBOARD_Z1 - BREADBOARD_HOLE_BOTTOM + 0.1

    for row in range(1, 31):
        y = BREADBOARD_ROW1_Y + (row - 1) * BREADBOARD_PITCH
        for x in BREADBOARD_COLUMNS.values():
            builder.Add(cutters, box(x - half, y - half, BREADBOARD_HOLE_BOTTOM, BREADBOARD_HOLE_SIZE, BREADBOARD_HOLE_SIZE, hole_depth))
            contact_plates.append(
                (box(x - 0.48, y - 0.48, BREADBOARD_HOLE_BOTTOM - 0.1, 0.96, 0.96, 0.1), "#363a3e")
            )

    rail_xs = (-23.5, -20.96, 20.96, 23.5)
    rail_rows = [group * 6 + offset for group in range(5) for offset in range(5)]
    for rail_row in rail_rows:
        y = BREADBOARD_ROW1_Y + (rail_row + 0.5) * BREADBOARD_PITCH
        for x in rail_xs:
            builder.Add(cutters, box(x - half, y - half, BREADBOARD_HOLE_BOTTOM, BREADBOARD_HOLE_SIZE, BREADBOARD_HOLE_SIZE, hole_depth))
            contact_plates.append(
                (box(x - 0.48, y - 0.48, BREADBOARD_HOLE_BOTTOM - 0.1, 0.96, 0.96, 0.1), "#363a3e")
            )

    cut_op = BRepAlgoAPI_Cut(body, cutters)
    if not cut_op.IsDone():
        raise RuntimeError("Failed to cut breadboard holes")
    body = cut_op.Shape()

    parts: list[ColoredPart] = [(body, "#e7e5da"), *contact_plates]

    stripe_y0 = BREADBOARD_Y0 + 3.0
    stripe_len = BREADBOARD_Y1 - BREADBOARD_Y0 - 6.0
    for x, color in ((-25.4, "#d9483b"), (-18.9, "#2d6eb5"), (18.6, "#d9483b"), (25.0, "#2d6eb5")):
        parts.append((box(x, stripe_y0, BREADBOARD_Z1, 0.55, stripe_len, 0.04), color))

    for col, cx in BREADBOARD_COLUMNS.items():
        parts.extend(breadboard_text(col.upper(), cx, BREADBOARD_Y0 + 1.35, 0.28, "#44494f"))
        parts.extend(breadboard_text(col.upper(), cx, BREADBOARD_Y1 - 2.0, 0.28, "#44494f"))

    for row in (1, 5, 10, 11, 12, 15, 20, 25, 30):
        ry = BREADBOARD_ROW1_Y + (row - 1) * BREADBOARD_PITCH
        color = "#d9483b" if row in (10, 11, 12) else "#44494f"
        parts.extend(breadboard_text(str(row), -16.6, ry, 0.24, color))
        parts.extend(breadboard_text(str(row), 16.4, ry, 0.24, color))

    for rx, sign, color in (
        (-23.5, "+", "#d9483b"),
        (-20.96, "-", "#2d6eb5"),
        (20.96, "+", "#d9483b"),
        (23.5, "-", "#2d6eb5"),
    ):
        parts.extend(breadboard_text(sign, rx, BREADBOARD_Y0 + 1.4, 0.32, color))
        parts.extend(breadboard_text(sign, rx, BREADBOARD_Y1 - 2.0, 0.32, color))

    return parts


def _vec(a: Point, b: Point) -> Point:
    return (b[0] - a[0], b[1] - a[1], b[2] - a[2])


def _norm(v: Point) -> float:
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def _unit(v: Point) -> Point:
    n = _norm(v)
    return (v[0] / n, v[1] / n, v[2] / n)


def _add(a: Point, b: Point, scale: float = 1.0) -> Point:
    return (a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale)


def build_wire_pipe(waypoints: list[Point], radius: float = 0.45, bend_radius: float = 2.0) -> TopoDS_Shape:
    wire_builder = BRepBuilderAPI_MakeWire()
    prev_end = waypoints[0]

    for index in range(1, len(waypoints) - 1):
        p_prev = waypoints[index - 1]
        p_curr = waypoints[index]
        p_next = waypoints[index + 1]
        v_in = _vec(p_curr, p_prev)
        v_out = _vec(p_curr, p_next)
        len_in = _norm(v_in)
        len_out = _norm(v_out)
        u_in = _unit(v_in)
        u_out = _unit(v_out)
        dot = max(-1.0, min(1.0, u_in[0] * u_out[0] + u_in[1] * u_out[1] + u_in[2] * u_out[2]))
        angle = math.acos(dot)
        if angle < 1e-3 or abs(math.pi - angle) < 1e-3:
            continue
        tan_half = math.tan(angle / 2.0)
        offset = min(bend_radius / tan_half, len_in * 0.42, len_out * 0.42)
        p_before = _add(p_curr, u_in, offset)
        p_after = _add(p_curr, u_out, offset)
        if _norm(_vec(prev_end, p_before)) > 1e-4:
            wire_builder.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(*prev_end), gp_Pnt(*p_before)).Edge())

        bisector = _unit((u_in[0] + u_out[0], u_in[1] + u_out[1], u_in[2] + u_out[2]))
        actual_r = offset * tan_half
        center_dist = actual_r / math.sin(angle / 2.0)
        arc_mid_dist = center_dist - actual_r
        p_mid = _add(p_curr, bisector, arc_mid_dist)
        arc = GC_MakeArcOfCircle(gp_Pnt(*p_before), gp_Pnt(*p_mid), gp_Pnt(*p_after)).Value()
        wire_builder.Add(BRepBuilderAPI_MakeEdge(arc).Edge())
        prev_end = p_after

    if _norm(_vec(prev_end, waypoints[-1])) > 1e-4:
        wire_builder.Add(BRepBuilderAPI_MakeEdge(gp_Pnt(*prev_end), gp_Pnt(*waypoints[-1])).Edge())

    spine = wire_builder.Wire()
    start_dir = _unit(_vec(waypoints[0], waypoints[1]))
    profile_wire = BRepBuilderAPI_MakeWire(
        BRepBuilderAPI_MakeEdge(
            gp_Circ(gp_Ax2(gp_Pnt(*waypoints[0]), gp_Dir(*start_dir)), radius)
        ).Edge()
    ).Wire()
    profile_face = BRepBuilderAPI_MakeFace(profile_wire).Face()
    pipe = BRepOffsetAPI_MakePipe(spine, profile_face)
    pipe.Build()
    if not pipe.IsDone():
        raise RuntimeError("Failed to sweep wire pipe")
    return pipe.Shape()


def write_step(destination: Path, label_name: str, parts: list[ColoredPart]) -> tuple[Point, Point]:
    bounds = [shape_bounds_mm(shape) for shape, _ in parts]
    lower = tuple(min(b[0][axis] for b in bounds) for axis in range(3))
    upper = tuple(max(b[1][axis] for b in bounds) for axis in range(3))
    center = tuple((lower[axis] + upper[axis]) / 2 for axis in range(3))

    document = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    color_tool = XCAFDoc_DocumentTool.ColorTool_s(document.Main())
    root = shape_tool.NewShape()
    TDataStd_Name.Set_s(root, TCollection_ExtendedString(label_name))

    for shape, color_hex in parts:
        if not BRepCheck_Analyzer(shape).IsValid():
            raise RuntimeError(f"Invalid BRep solid for {label_name}")
        centered = translate_shape_mm(shape, tuple(-axis for axis in center))
        label = shape_tool.AddShape(centered, False)
        rgb = [int(color_hex[index : index + 2], 16) / 255 for index in (1, 3, 5)]
        color_tool.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_sRGB), XCAFDoc_ColorGen)
        shape_tool.AddComponent(root, label, TopLoc_Location())

    shape_tool.UpdateAssemblies()
    writer = STEPCAFControl_Writer()
    if not writer.Transfer(document, STEPControl_AsIs):
        raise RuntimeError(f"Could not transfer {label_name} XCAF document")
    header = APIHeaderSection_MakeHeader(writer.ChangeWriter().Model())
    header.SetTimeStamp(TCollection_HAsciiString("2026-01-01T00:00:00"))
    if writer.Write(str(destination)) != IFSelect_RetDone:
        raise RuntimeError(f"Could not write {destination}")
    stabilize_step_presentation(destination)

    written_low, written_high = shape_bounds_mm(xcaf_shape(read_xcaf_document(destination)))
    dims_zup = tuple(round(written_high[axis] - written_low[axis], 9) for axis in range(3))
    return center, dims_zup


@dataclass(frozen=True)
class WireSpec:
    node_id: str
    fixture_name: str
    name: str
    color: str
    waypoints: list[Point]


def build_wire_specs() -> list[WireSpec]:
    pin_5v = UNO_PINS["5V"]
    pin_d9 = UNO_PINS["D9"]
    pin_d10 = UNO_PINS["D10"]
    pin_gnd_d = UNO_PINS["GND_D"]
    pin_d6 = UNO_PINS["D6"]
    pin_gnd_p = UNO_PINS["GND_P1"]

    bb_d10 = breadboard_hole("d", 10)
    bb_c11 = breadboard_hole("c", 11)
    bb_j12 = breadboard_hole("j", 12)
    bb_i12 = breadboard_hole("i", 12)

    return [
        WireSpec(
            "comp_wire_supply",
            "wire_supply.step",
            "Uno Power 5V to HC-SR04 VCC",
            "#d54136",
            [
                (-3.81, 14.35, 50.12),
                (-3.81, 21.0, 47.0),
                (25.5, 21.0, 47.0),
                (25.5, pin_5v[1], 47.0),
                (pin_5v[0], pin_5v[1], 47.0),
                pin_5v,
            ],
        ),
        WireSpec(
            "comp_wire_trig",
            "wire_trig.step",
            "Uno Digital D9 to HC-SR04 TRIG",
            "#399967",
            [
                (-1.27, 14.35, 50.12),
                (-1.27, 24.0, 50.12),
                (pin_d9[0], 24.0, 50.12),
                (pin_d9[0], pin_d9[1], 50.12),
                pin_d9,
            ],
        ),
        WireSpec(
            "comp_wire_echo",
            "wire_echo.step",
            "Uno Digital D10 to HC-SR04 ECHO",
            "#4491d1",
            [
                (1.27, 14.35, 50.12),
                (1.27, 27.0, 52.8),
                (pin_d10[0], 27.0, 52.8),
                (pin_d10[0], pin_d10[1], 52.8),
                pin_d10,
            ],
        ),
        WireSpec(
            "comp_wire_ground",
            "wire_ground.step",
            "Uno Digital GND to HC-SR04 GND",
            "#424951",
            [
                (3.81, 14.35, 50.12),
                (3.81, 30.0, 55.5),
                (pin_gnd_d[0], 30.0, 55.5),
                (pin_gnd_d[0], pin_gnd_d[1], 55.5),
                pin_gnd_d,
            ],
        ),
        WireSpec(
            "comp_wire_drive",
            "wire_drive.step",
            "Uno Digital D6 to breadboard d10 (R1 lead 1)",
            "#e2a522",
            [
                pin_d6,
                (pin_d6[0], pin_d6[1], 19.0),
                (pin_d6[0], bb_d10[1], 19.0),
                (bb_d10[0], bb_d10[1], 19.0),
                bb_d10,
            ],
        ),
        WireSpec(
            "comp_wire_anode",
            "wire_anode.step",
            "Breadboard c11 (R1 lead 2) to LED anode",
            "#e27336",
            [
                bb_c11,
                (bb_c11[0], bb_c11[1], 22.0),
                (bb_c11[0], 22.0, 22.0),
                (-1.25, 16.0, 29.0),
                (-1.25, 9.7, 29.7),
            ],
        ),
        WireSpec(
            "comp_wire_return",
            "wire_return.step",
            "LED cathode to breadboard j12",
            "#636674",
            [
                (1.25, 9.7, 29.7),
                (1.25, 16.0, 29.0),
                (bb_j12[0], 22.0, 22.0),
                (bb_j12[0], bb_j12[1], 22.0),
                bb_j12,
            ],
        ),
        WireSpec(
            "comp_groundlead",
            "groundlead.step",
            "Breadboard i12 to Uno Power GND",
            "#454f53",
            [
                bb_i12,
                (bb_i12[0], bb_i12[1], 25.0),
                (bb_i12[0], pin_gnd_p[1], 25.0),
                (pin_gnd_p[0], pin_gnd_p[1], 25.0),
                pin_gnd_p,
            ],
        ),
    ]


def zup_to_yup_meters(pt: Point) -> list[float]:
    return [round(pt[0] / 1000, 9), round(pt[2] / 1000, 9), round(-pt[1] / 1000, 9)]


def zup_dims_to_yup(dims: Point) -> list[float]:
    return [dims[0], dims[2], dims[1]]


def local_port_yup(world_zup: Point, node_rest_yup: list[float]) -> list[float]:
    world_yup = zup_to_yup_meters(world_zup)
    return [round(world_yup[i] - node_rest_yup[i], 9) for i in range(3)]


def update_catalog(
    bb_center: Point,
    bb_dims: Point,
    bb_sha: str,
    wire_results: dict[str, tuple[Point, Point, str, str]],
) -> None:
    spec = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    nodes = {node["id"]: node for node in spec["nodes"]}

    uno_path = FIXTURE_DIR / "uno.step"
    uno_sha = hashlib.sha256(uno_path.read_bytes()).hexdigest()
    uno = nodes["comp_uno"]
    uno["expectedStepSha256"] = uno_sha
    uno_rest = uno["restPositionMeters"]
    uno["ports"] = [
        {
            "portId": "port_supply",
            "label": "Power 5V",
            "connectorType": "Uno R3 Power header pin 5 (5V)",
            "busKind": "dc_power",
            "role": "source",
            "localPositionMeters": local_port_yup(UNO_PINS["5V"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
        {
            "portId": "port_trig",
            "label": "Digital D9",
            "connectorType": "Uno R3 Digital header pin D9",
            "busKind": "pwm_signal",
            "role": "source",
            "localPositionMeters": local_port_yup(UNO_PINS["D9"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
        {
            "portId": "port_echo",
            "label": "Digital D10",
            "connectorType": "Uno R3 Digital header pin D10",
            "busKind": "pwm_signal",
            "role": "sink",
            "localPositionMeters": local_port_yup(UNO_PINS["D10"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
        {
            "portId": "port_ground",
            "label": "Digital GND",
            "connectorType": "Uno R3 Digital header GND pin",
            "busKind": "dc_power",
            "role": "bidirectional",
            "localPositionMeters": local_port_yup(UNO_PINS["GND_D"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
        {
            "portId": "port_nose",
            "label": "Digital D6",
            "connectorType": "Uno R3 Digital header pin D6",
            "busKind": "dc_power",
            "role": "bidirectional",
            "localPositionMeters": local_port_yup(UNO_PINS["D6"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
        {
            "portId": "port_return",
            "label": "Power GND",
            "connectorType": "Uno R3 Power header GND pin",
            "busKind": "dc_power",
            "role": "bidirectional",
            "localPositionMeters": local_port_yup(UNO_PINS["GND_P1"], uno_rest),
            "exitDirection": [0, 1, 0],
        },
    ]

    usb_y_delta_m = round((84.0 - USB_CENTER_Y) / 1000, 9)
    nodes["comp_usbplug"]["restPositionMeters"] = [0.0955, 0.0122, round(-0.084 + usb_y_delta_m, 9)]
    nodes["comp_usbcord"]["restPositionMeters"] = [
        0.12171713716560063,
        0.011843651066008683,
        round(-0.08451418510567421 + usb_y_delta_m, 9),
    ]

    bb = nodes["comp_breadboard"]
    bb["dimensionsMm"] = zup_dims_to_yup(bb_dims)
    bb["restPositionMeters"] = zup_to_yup_meters(bb_center)
    bb["expectedStepSha256"] = bb_sha
    bb_rest = bb["restPositionMeters"]
    bb["ports"] = [
        {
            "portId": f"port_{col}{row}",
            "label": f"Breadboard {col}{row}",
            "connectorType": "Half-size breadboard tie-point socket",
            "busKind": "dc_power",
            "role": "bidirectional",
            "localPositionMeters": local_port_yup(breadboard_hole(col, row), bb_rest),
            "exitDirection": [0, 1, 0],
        }
        for col, row in (("a", 10), ("d", 10), ("a", 11), ("c", 11), ("i", 12), ("j", 12))
    ]

    for node_id, (center, dims, sha, name) in wire_results.items():
        node = nodes[node_id]
        node["name"] = name
        node["dimensionsMm"] = zup_dims_to_yup(dims)
        node["restPositionMeters"] = zup_to_yup_meters(center)
        node["expectedStepSha256"] = sha

    rel_updates: dict[str, tuple[str, str]] = {
        "rel_mount_r1": (
            "Insert R1 leads into breadboard holes a10 and a11.",
            "Bridges breadboard row 10 (D6 input) to row 11 (LED anode) through a 330 ohm resistor.",
        ),
        "rel_elec_supply": (
            "Red jumper from Uno Power 5V socket to HC-SR04 VCC pin.",
            "Supplies 5V power to the HC-SR04 ultrasonic sensor.",
        ),
        "rel_elec_trig": (
            "Green jumper from Uno Digital D9 socket to HC-SR04 TRIG pin.",
            "Drives the ultrasonic trigger pulse from Digital pin D9.",
        ),
        "rel_elec_echo": (
            "Blue jumper from HC-SR04 ECHO pin to Uno Digital D10 socket.",
            "Returns the ultrasonic echo pulse to Digital pin D10.",
        ),
        "rel_elec_ground": (
            "Dark grey jumper from Uno Digital GND socket to HC-SR04 GND pin.",
            "Completes the HC-SR04 ground reference on the Digital header GND pin.",
        ),
        "rel_elec_drive": (
            "Yellow jumper from Uno Digital D6 socket to breadboard d10 (row 10, joined to R1 at a10).",
            "Drives the nose LED circuit through R1 from Digital pin D6.",
        ),
        "rel_elec_anode": (
            "Orange jumper from breadboard c11 (row 11, joined to R1 at a11) to LED anode.",
            "Feeds current-limited output from R1 to the red LED anode.",
        ),
        "rel_elec_return": (
            "Slate jumper from LED cathode to breadboard j12 (row 12), then charcoal jumper from i12 to Uno Power GND.",
            "Returns the nose LED cathode to the Uno Power header GND pin via breadboard row 12.",
        ),
        "rel_attach_groundlead": (
            "Charcoal jumper plugged into breadboard i12 and Uno Power GND.",
            "Connects breadboard row 12 return bus to the Uno Power header GND socket.",
        ),
        "rel_retain_wire_supply": (
            "Routed from Uno Power 5V socket to HC-SR04 VCC pin.",
            "Direct 5V power jumper between the Uno Power header and HC-SR04.",
        ),
        "rel_retain_wire_trig": (
            "Routed from Uno Digital D9 socket to HC-SR04 TRIG pin.",
            "Direct trigger signal jumper between the Uno Digital header and HC-SR04.",
        ),
        "rel_retain_wire_echo": (
            "Routed from Uno Digital D10 socket to HC-SR04 ECHO pin.",
            "Direct echo signal jumper between the Uno Digital header and HC-SR04.",
        ),
        "rel_retain_wire_ground": (
            "Routed from Uno Digital GND socket to HC-SR04 GND pin.",
            "Direct ground jumper between the Uno Digital header and HC-SR04.",
        ),
        "rel_retain_wire_drive": (
            "Plugged into Uno Digital D6 socket and breadboard hole d10.",
            "Connects Digital D6 to breadboard row 10 (R1 lead 1 at a10).",
        ),
        "rel_retain_wire_anode": (
            "Plugged into breadboard hole c11 and routed to the nose LED anode.",
            "Connects breadboard row 11 (R1 lead 2 at a11) to the nose LED anode.",
        ),
        "rel_retain_wire_return": (
            "Routed from the nose LED cathode to breadboard hole j12.",
            "Connects the nose LED cathode to breadboard row 12 (return jumper at i12).",
        ),
    }

    for rel in spec["relationships"]:
        if rel["id"] in rel_updates:
            rel["howConnected"], rel["whyConnected"] = rel_updates[rel["id"]]
        if rel["id"] in (
            "rel_retain_wire_supply",
            "rel_retain_wire_trig",
            "rel_retain_wire_echo",
            "rel_retain_wire_ground",
        ):
            rel["toComponentId"] = "comp_uno"

    for step in spec["assemblySteps"]:
        if step["id"] == "step_wire":
            step["summary"] = (
                "The Uno PCB, labeled headers, USB-B socket, and microcontroller form one complete controller board. "
                "Seat R1 across breadboard a10–a11, jump Uno D6 to d10, c11 to the LED anode, LED cathode to j12, and i12 to Uno Power GND. "
                "Connect HC-SR04 VCC to Uno Power 5V, TRIG to Digital D9, ECHO to Digital D10, and GND to Digital GND. "
                "Breadboard contacts and lead extensions are simplified."
            )

    CATALOG_PATH.write_text(json.dumps(spec, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    bb_parts = build_breadboard()
    bb_path = FIXTURE_DIR / "breadboard.step"
    bb_center, bb_dims = write_step(bb_path, "Half-size breadboard", bb_parts)
    bb_sha = hashlib.sha256(bb_path.read_bytes()).hexdigest()

    wire_results: dict[str, tuple[Point, Point, str, str]] = {}
    for wire_spec in build_wire_specs():
        shape = build_wire_pipe(wire_spec.waypoints)
        out_path = FIXTURE_DIR / wire_spec.fixture_name
        center, dims = write_step(out_path, wire_spec.name, [(shape, wire_spec.color)])
        sha = hashlib.sha256(out_path.read_bytes()).hexdigest()
        wire_results[wire_spec.node_id] = (center, dims, sha, wire_spec.name)

    update_catalog(bb_center, bb_dims, bb_sha, wire_results)
    print(json.dumps({"breadboardSha": bb_sha, "wires": {k: v[2] for k, v in wire_results.items()}}, indent=2))


if __name__ == "__main__":
    main()
