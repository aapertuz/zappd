from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

from OCP.APIHeaderSection import APIHeaderSection_MakeHeader
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakePolygon
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepOffsetAPI import BRepOffsetAPI_ThruSections
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakePrism
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Vec
from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString, TCollection_HAsciiString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Shape, TopoDS_Wire
from OCP.XCAFDoc import XCAFDoc_ColorGen, XCAFDoc_DocumentTool

from catalog_ingestor import read_xcaf_document, stabilize_step_presentation, xcaf_shape
from geometry_pipeline import shape_bounds_mm, translate_shape_mm


class Color(StrEnum):
    PCB = "#165e81"
    SILK = "#eef2f4"
    SILVER = "#d4d8dc"
    SHIELD = "#c8cfd4"
    HEADER = "#252c32"
    SOCKET = "#22272c"
    MICROCONTROLLER = "#2f353b"
    ETCH = "#7d868e"
    PACKAGE = "#252a30"
    GOLD = "#d9b04c"
    RED = "#d9483b"
    GREEN = "#3eb85b"
    AMBER = "#e59a24"


Point = tuple[float, float, float]
Part = tuple[TopoDS_Shape, Color]

PCB_TOP = 6.8
PIN_PITCH = 2.54
HEADER_TOP = 13.8
SOCKET_BOTTOM = 11.0
SOCKET_WIDTH = 1.25
USB_CENTER_Y = 63.4
JACK_CENTER_Y = 93.8
DEFAULT_STEP = Path(__file__).resolve().parent / "fixtures/grumpy_desk_pet_v2/uno.step"


@dataclass(frozen=True)
class HeaderBank:
    name: str
    x: float
    y: float
    pins: tuple[str, ...]

    @property
    def count(self) -> int:
        return len(self.pins)

    def pin_centers(self) -> list[tuple[str, float, float]]:
        return [
            (pin, round(self.x + (index + 0.5) * PIN_PITCH, 4), round(self.y + PIN_PITCH / 2, 4))
            for index, pin in enumerate(self.pins)
        ]


HEADER_BANKS = (
    HeaderBank("digital_low", 34.36, 50.0, ("D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7")),
    HeaderBank(
        "digital_high",
        56.20,
        50.0,
        ("D8", "D9", "D10", "D11", "D12", "D13", "GND_D", "AREF", "SDA", "SCL"),
    ),
    HeaderBank("analog", 35.37, 96.0, ("A5", "A4", "A3", "A2", "A1", "A0")),
    HeaderBank("power", 53.15, 96.0, ("VIN", "GND_P2", "GND_P1", "5V", "3V3", "RST", "IOREF", "NC")),
)

UNO_PINS: dict[str, Point] = {
    pin: (x, y, SOCKET_BOTTOM)
    for bank in HEADER_BANKS
    for pin, x, y in bank.pin_centers()
}


def box(x: float, y: float, z: float, dx: float, dy: float, dz: float) -> TopoDS_Shape:
    return BRepPrimAPI_MakeBox(gp_Pnt(x, y, z), dx, dy, dz).Shape()


def cylinder(origin: Point, radius: float, height: float, direction: Point = (0, 0, 1)) -> TopoDS_Shape:
    axes = gp_Ax2(gp_Pnt(*origin), gp_Dir(*direction))
    return BRepPrimAPI_MakeCylinder(axes, radius, height).Shape()


def polygon(points: list[Point]) -> TopoDS_Wire:
    wire = BRepBuilderAPI_MakePolygon()
    for point in points:
        wire.Add(gp_Pnt(*point))
    wire.Close()
    return wire.Wire()


def prism(points: list[Point], direction: Point) -> TopoDS_Shape:
    face = BRepBuilderAPI_MakeFace(polygon(points)).Face()
    return BRepPrimAPI_MakePrism(face, gp_Vec(*direction)).Shape()


def loft(sections: list[list[Point]]) -> TopoDS_Shape:
    solid = BRepOffsetAPI_ThruSections(True, True)
    for section in sections:
        solid.AddWire(polygon(section))
    solid.Build()
    return solid.Shape()


def cut(shape: TopoDS_Shape, tool: TopoDS_Shape) -> TopoDS_Shape:
    operation = BRepAlgoAPI_Cut(shape, tool)
    if not operation.IsDone():
        raise RuntimeError("Could not cut Uno board geometry")
    return operation.Shape()


def build_pcb() -> list[Part]:
    outline = [
        (29, 48),
        (97.6, 48),
        (97.6, 101.4),
        (29, 101.4),
        (29, 94.8),
        (32.7, 91.1),
        (32.7, 56.9),
        (29, 53.2),
    ]
    board = prism([(x, y, 5.2) for x, y in outline], (0, 0, 1.6))
    pads = []
    for x, y in ((34.9, 58.2), (34.9, 91.2), (93.7, 84.7), (93.9, 53.0)):
        hole = cylinder((x, y, 5), 1.6, 2.1)
        board = cut(board, hole)
        pads.append((cut(cylinder((x, y, PCB_TOP), 2.16, 0.14), hole), Color.SILVER))
    return [(board, Color.PCB), *pads]


def build_headers() -> list[Part]:
    parts: list[Part] = []
    for bank in HEADER_BANKS:
        housing = box(bank.x, bank.y, PCB_TOP, bank.count * PIN_PITCH, PIN_PITCH, HEADER_TOP - PCB_TOP)
        for _, x, y in bank.pin_centers():
            opening = box(
                x - SOCKET_WIDTH / 2, y - SOCKET_WIDTH / 2, SOCKET_BOTTOM, SOCKET_WIDTH, SOCKET_WIDTH, 3
            )
            rim_blank = box(x - 0.9, y - 0.9, HEADER_TOP - 0.2, 1.8, 1.8, 0.2)
            contact_base = box(x - 0.55, y - 0.55, SOCKET_BOTTOM - 0.15, 1.1, 1.1, 0.15)
            housing = cut(cut(cut(housing, opening), rim_blank), contact_base)
            pad_y = bank.y + PIN_PITCH if bank.y == 50 else bank.y - 0.4
            parts.extend(
                (
                    (cut(rim_blank, opening), Color.SHIELD),
                    (contact_base, Color.SHIELD),
                    (box(x - 0.4, pad_y, PCB_TOP, 0.8, 0.4, 0.12), Color.SILVER),
                )
            )
        parts.append((housing, Color.HEADER))
    return parts


def build_usb_socket() -> list[Part]:
    y0 = USB_CENTER_Y - 6.0
    y1 = USB_CENTER_Y + 6.0

    def shield_profile(x: float, inset: float) -> list[Point]:
        return [
            (x, y0 + inset, PCB_TOP + inset),
            (x, y1 - inset, PCB_TOP + inset),
            (x, y1 - inset, 16.8 - inset),
            (x, y1 - 1.0 - inset, 17.8 - inset),
            (x, y0 + 1.0 + inset, 17.8 - inset),
            (x, y0 + inset, 16.8 - inset),
        ]

    shell = loft([shield_profile(82, 0), shield_profile(97.45, 0), shield_profile(98, 0.32)])
    cavity = box(85.2, y0 + 1.0, 8, 13, 10, 8.4)
    shell = cut(shell, cavity)
    return [
        (shell, Color.SHIELD),
        (box(85.2, y0 + 1.0, 8, 0.8, 10, 8.4), Color.SOCKET),
        (box(86, y0 + 2.65, 10.7, 4.6, 6.7, 2.7), Color.SILK),
        (box(84.8, y0 - 1.2, PCB_TOP, 2.5, 1.2, 0.55), Color.SHIELD),
        (box(84.8, y1, PCB_TOP, 2.5, 1.2, 0.55), Color.SHIELD),
    ]


def build_main_controller() -> list[Part]:
    center_y = 80.4

    def chip_profile(z: float, inset: float) -> list[Point]:
        return [
            (43 + inset, center_y - 2.85 + inset, z),
            (77 - inset, center_y - 2.85 + inset, z),
            (77 - inset, center_y + 2.85 - inset, z),
            (43 + inset, center_y + 2.85 - inset, z),
        ]

    socket = box(43, center_y - 2.85, PCB_TOP, 34, 5.7, 1.8)
    chip = loft([chip_profile(8.6, 0), chip_profile(10.9, 0), chip_profile(11.4, 0.45)])
    chip = cut(chip, cylinder((43.35, center_y, 10.45), 0.96, 1.1))
    etched_stripe = box(45.1, center_y - 1.9, 11.38, 0.38, 3.8, 0.02)
    chip = cut(chip, etched_stripe)
    parts = [(socket, Color.SOCKET), (chip, Color.MICROCONTROLLER), (etched_stripe, Color.ETCH)]
    for pin in range(14):
        x = 60 + (pin - 6.5) * PIN_PITCH
        for side in (-1, 1):
            profile = [
                (2.85, 8.92),
                (3.43, 8.92),
                (3.72, 8.62),
                (3.98, PCB_TOP),
                (3.65, PCB_TOP),
                (3.4, 8.4),
                (2.85, 8.64),
            ]
            points = [(x - 0.21, center_y + side * reach, z) for reach, z in profile]
            parts.append((prism(points, (0.42, 0, 0)), Color.SILVER))
    return parts


def build_power_input() -> list[Part]:
    axis = (1, 0, 0)
    jack_center = (93, JACK_CENTER_Y, 12.8)
    bore = cylinder(jack_center, 2.7, 5.2, axis)
    rim_blank = cylinder((97.3, JACK_CENTER_Y, 12.8), 3.45, 0.7, axis)
    jack = cut(cut(box(83.6, JACK_CENTER_Y - 4.5, PCB_TOP, 14.4, 9, 10.8), bore), rim_blank)
    parts = [
        (jack, Color.SOCKET),
        (cut(rim_blank, bore), Color.SHIELD),
        (cylinder(jack_center, 0.75, 4.35, axis), Color.SILVER),
        (box(72.2, 88.7, 6.98, 5, 3.1, 1.65), Color.SOCKET),
        (box(73.7, 87.0, PCB_TOP, 2, 1.7, 0.35), Color.SILVER),
    ]
    for x in (73, 74.7, 76.4):
        lead = prism(
            [
                (x - 0.24, y, z)
                for y, z in (
                    (91.8, 7.58),
                    (92.4, 7.58),
                    (93.2, 6.98),
                    (93.9, 6.98),
                    (93.9, PCB_TOP),
                    (93.13, PCB_TOP),
                    (92.35, 7.35),
                    (91.8, 7.35),
                )
            ],
            (0.48, 0, 0),
        )
        parts.append((lead, Color.SILVER))
    for x, y in ((81, 87.8), (87.3, 84.0)):
        parts.extend(
            (
                (cylinder((x, y, PCB_TOP), 2.6, 6.2), Color.PACKAGE),
                (cylinder((x, y, 13), 2.5, 0.32), Color.SILVER),
            )
        )
    return parts


def build_icsp(x: float, y: float) -> list[Part]:
    parts = [(box(x - 1.27, y - 1.27, PCB_TOP, 3 * PIN_PITCH, 2 * PIN_PITCH, 2), Color.SOCKET)]
    for column in range(3):
        for row in range(2):
            pin_x, pin_y = x + column * PIN_PITCH, y + row * PIN_PITCH
            parts.append((box(pin_x - 0.31, pin_y - 0.31, 8.8, 0.62, 0.62, 2.6), Color.GOLD))
    return parts


def build_usb_controller() -> list[Part]:
    x, y = 74, 65.6
    parts = [(box(x - 2.6, y - 2.6, PCB_TOP, 5.2, 5.2, 1.4), Color.PACKAGE)]
    for direction_x, direction_y in ((1, 0), (0, 1), (-1, 0), (0, -1)):
        for pin in range(8):
            offset = (pin - 3.5) * 0.6 - 0.11
            profile = (
                (2.6, 7.58),
                (2.98, 7.58),
                (3.24, 7),
                (3.7, 7),
                (3.7, PCB_TOP),
                (3.1, PCB_TOP),
                (2.84, 7.38),
                (2.6, 7.38),
            )
            points = [
                (
                    x + direction_x * reach - direction_y * offset,
                    y + direction_y * reach + direction_x * offset,
                    z,
                )
                for reach, z in profile
            ]
            parts.append((prism(points, (-direction_y * 0.22, direction_x * 0.22, 0)), Color.SILVER))
    return parts


def build_crystal() -> Part:
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeWire
    from OCP.GC import GC_MakeArcOfCircle

    x, y, radius, length = 55, 71.9, 1.55, 6.4
    left, right = x - length / 2 + radius, x + length / 2 - radius
    lower_left, lower_right = gp_Pnt(left, y - radius, PCB_TOP), gp_Pnt(right, y - radius, PCB_TOP)
    upper_left, upper_right = gp_Pnt(left, y + radius, PCB_TOP), gp_Pnt(right, y + radius, PCB_TOP)
    wire = BRepBuilderAPI_MakeWire(
        BRepBuilderAPI_MakeEdge(lower_left, lower_right).Edge(),
        BRepBuilderAPI_MakeEdge(
            GC_MakeArcOfCircle(lower_right, gp_Pnt(right + radius, y, PCB_TOP), upper_right).Value()
        ).Edge(),
        BRepBuilderAPI_MakeEdge(upper_right, upper_left).Edge(),
        BRepBuilderAPI_MakeEdge(
            GC_MakeArcOfCircle(upper_left, gp_Pnt(left - radius, y, PCB_TOP), lower_left).Value()
        ).Edge(),
    )
    face = BRepBuilderAPI_MakeFace(wire.Wire()).Face()
    return BRepPrimAPI_MakePrism(face, gp_Vec(0, 0, 2)).Shape(), Color.SILVER


def build_surface_components() -> list[Part]:
    parts = [
        (box(86.2, 51.6, PCB_TOP, 4.5, 4.5, 1.65), Color.SHIELD),
        (cylinder((88.45, 53.85, 8.45), 1.38, 1.25), Color.RED),
    ]
    markings = (
        (67.2, 60.8, Color.GREEN),
        (63.9, 60.8, Color.AMBER),
        (60.6, 60.8, Color.AMBER),
        (57.3, 60.8, Color.AMBER),
        (65.0, 68.0, Color.PACKAGE),
        (65.0, 70.1, Color.PACKAGE),
        (68.1, 70.1, Color.ETCH),
        (60.7, 89.2, Color.PACKAGE),
        (63.4, 89.2, Color.ETCH),
        (66.1, 89.2, Color.PACKAGE),
    )
    for x, y, color in markings:
        parts.extend(
            (
                (box(x, y, PCB_TOP, 0.38, 0.95, 0.42), Color.SILVER),
                (box(x + 0.38, y, PCB_TOP, 1.08, 0.95, 0.5), color),
                (box(x + 1.46, y, PCB_TOP, 0.38, 0.95, 0.42), Color.SILVER),
            )
        )
    return parts


GLYPHS: dict[str, tuple[str, ...]] = {
    "0": ("111", "101", "101", "101", "111"),
    "1": ("010", "110", "010", "010", "111"),
    "3": ("111", "001", "111", "001", "111"),
    "5": ("111", "100", "111", "001", "111"),
    "6": ("111", "100", "111", "101", "111"),
    "9": ("111", "101", "111", "001", "111"),
    "A": ("010", "101", "111", "101", "101"),
    "D": ("110", "101", "101", "101", "110"),
    "G": ("111", "100", "101", "101", "111"),
    "I": ("111", "010", "010", "010", "111"),
    "L": ("100", "100", "100", "100", "111"),
    "N": ("1001", "1101", "1011", "1001", "1001"),
    "O": ("0110", "1001", "1001", "1001", "0110"),
    "R": ("110", "101", "110", "101", "101"),
    "T": ("111", "010", "010", "010", "010"),
    "U": ("1001", "1001", "1001", "1001", "0110"),
    "V": ("101", "101", "101", "101", "010"),
    "X": ("101", "101", "010", "101", "101"),
}


def silk_text(text: str, x: float, y: float, pitch: float) -> list[Part]:
    parts = []
    for character in text:
        glyph = GLYPHS[character]
        for row_index, row in enumerate(glyph):
            for column, pixel in enumerate(row):
                if pixel == "1":
                    parts.append(
                        (
                            box(x + column * pitch, y - row_index * pitch, PCB_TOP, pitch, pitch, 0.045),
                            Color.SILK,
                        )
                    )
        x += (len(glyph[0]) + 1) * pitch
    return parts


def silk_centered(text: str, center_x: float, top_y: float, pitch: float) -> list[Part]:
    total_cols = sum(len(GLYPHS[ch][0]) + 1 for ch in text) - 1
    return silk_text(text, center_x - (total_cols * pitch) / 2, top_y, pitch)


def build_silkscreen() -> list[Part]:
    lines = [
        (30.6, 48.65, 65.6, 0.26),
        (30.6, 100.5, 65.6, 0.26),
        (33.3, 58.2, 0.24, 32.1),
        (96.5, 71.0, 0.24, 16.5),
        (46.8, 89.8, 15, 0.35),
        (46.8, 89.05, 15, 0.21),
    ]
    for bank in HEADER_BANKS:
        legend_y = 53.05 if bank.y == 50 else 95.35
        lines.append((bank.x, legend_y, bank.count * PIN_PITCH, 0.22))
        for pin, px, _ in bank.pin_centers():
            if pin in ("D6", "D9", "D10", "GND_D", "5V", "GND_P1"):
                tick_y = 53.27 if bank.y == 50 else 94.55
                lines.append((px - 0.22, tick_y, 0.44, 0.8))

    pin_labels = (
        ("D0", UNO_PINS["D0"][0], 55.6),
        ("D6", UNO_PINS["D6"][0], 55.6),
        ("D9", UNO_PINS["D9"][0] - 0.6, 55.6),
        ("10", UNO_PINS["D10"][0] + 0.6, 55.6),
        ("GND", UNO_PINS["GND_D"][0], 55.6),
        ("A5", UNO_PINS["A5"][0], 94.1),
        ("A0", UNO_PINS["A0"][0], 94.1),
        ("VIN", UNO_PINS["VIN"][0] - 0.5, 94.1),
        ("GND", UNO_PINS["GND_P1"][0] - 0.6, 94.1),
        ("5V", UNO_PINS["5V"][0] + 0.7, 94.1),
        ("3V3", UNO_PINS["3V3"][0] + 1.8, 94.1),
    )

    parts: list[Part] = [
        *((box(x, y, PCB_TOP, dx, dy, 0.045), Color.SILK) for x, y, dx, dy in lines),
        *silk_text("UNO", 47, 87.8, 0.56),
        *silk_text("ON", 67.0, 60.2, 0.21),
        *silk_text("L", 64.2, 60.2, 0.21),
        *silk_text("TX", 60.6, 60.2, 0.21),
        *silk_text("RX", 57.3, 60.2, 0.21),
    ]
    for label, cx, ty in pin_labels:
        parts.extend(silk_centered(label, cx, ty, 0.24))
    return parts


def write_board(destination: Path, parts: list[Part]) -> Point:
    bounds = [shape_bounds_mm(shape) for shape, _ in parts]
    center = tuple(
        (min(lower[axis] for lower, _ in bounds) + max(upper[axis] for _, upper in bounds)) / 2
        for axis in range(3)
    )
    document = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    color_tool = XCAFDoc_DocumentTool.ColorTool_s(document.Main())
    board = shape_tool.NewShape()
    TDataStd_Name.Set_s(board, TCollection_ExtendedString("Uno-compatible controller board"))
    for shape, color_hex in parts:
        if not BRepCheck_Analyzer(shape).IsValid():
            raise RuntimeError(f"Invalid Uno board solid with color {color_hex}")
        centered = translate_shape_mm(shape, tuple(-axis for axis in center))
        label = shape_tool.AddShape(centered, False)
        rgb = [int(color_hex[index : index + 2], 16) / 255 for index in (1, 3, 5)]
        color_tool.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_sRGB), XCAFDoc_ColorGen)
        shape_tool.AddComponent(board, label, TopLoc_Location())

    shape_tool.UpdateAssemblies()
    writer = STEPCAFControl_Writer()
    if not writer.Transfer(document, STEPControl_AsIs):
        raise RuntimeError("Could not transfer the Uno XCAF document")
    header = APIHeaderSection_MakeHeader(writer.ChangeWriter().Model())
    header.SetTimeStamp(TCollection_HAsciiString("2026-01-01T00:00:00"))
    if writer.Write(str(destination)) != IFSelect_RetDone:
        raise RuntimeError(f"Could not write {destination}")
    stabilize_step_presentation(destination)
    return center


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the Grumpy Desk Pet Uno STEP fixture")
    parser.add_argument("--output", type=Path, default=DEFAULT_STEP)
    destination = parser.parse_args().output
    parts = [
        *build_pcb(),
        *build_headers(),
        *build_usb_socket(),
        *build_main_controller(),
        *build_power_input(),
        *build_icsp(35.0, 79.0),
        *build_icsp(75.3, 58.2),
        *build_usb_controller(),
        build_crystal(),
        *build_surface_components(),
        *build_silkscreen(),
    ]
    x, y, z = write_board(destination, parts)
    lower, upper = shape_bounds_mm(xcaf_shape(read_xcaf_document(destination)))
    if any(abs(lo + hi) > 0.002 for lo, hi in zip(lower, upper)):
        raise RuntimeError("The Uno STEP fixture is off-center")
    dimensions = [round(upper[axis] - lower[axis], 9) for axis in (0, 2, 1)]
    print(
        json.dumps(
            {
                "dimensionsMm": dimensions,
                "restPositionMeters": [round(axis / 1000, 9) for axis in (x, z, -y)],
                "expectedStepSha256": hashlib.sha256(destination.read_bytes()).hexdigest(),
                "pins": UNO_PINS,
            }
        )
    )


if __name__ == "__main__":
    main()
