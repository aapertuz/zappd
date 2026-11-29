from __future__ import annotations

import argparse
import json
import math
from dataclasses import dataclass
from pathlib import Path

from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.Extrema import Extrema_ExtFlag_MIN
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Shape
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.collections import Sequence_TDF_Label
from OCP.gp import gp_Trsf, gp_Vec

from cad_pose import rotate_vector, world_rotation
from catalog_ingestor import count_brep_faces, read_xcaf_document
from geometry_pipeline import interference_volume_mm3, shape_bounds_mm
from validation_checks import INTERFERENCE_TOLERANCE_MM3

Vector = tuple[float, float, float]
Bounds = tuple[Vector, Vector]

UP = (0.0, 1.0, 0.0)
BOUND_TOLERANCE_MM = 1e-6
MIN_INTERVAL_MM = 0.5
FACE_PAIR_LIMIT = 25_000


@dataclass(frozen=True)
class Occurrence:
    shape: TopoDS_Shape
    bounds: Bounds
    faces: int
    has_solid: bool


def read_occurrences(path: Path) -> dict[str, Occurrence]:
    document = read_xcaf_document(path)
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    roots = Sequence_TDF_Label()
    tool.GetFreeShapes(roots)
    if roots.Length() != 1:
        raise ValueError("Aero X4 STEP must have exactly one assembly root")

    labels = Sequence_TDF_Label()
    tool.GetComponents_s(roots.Value(1), labels)
    occurrences = {}
    for index in range(1, labels.Length() + 1):
        instance = labels.Value(index)
        definition = TDF_Label()
        name = TDataStd_Name()
        if not tool.GetReferredShape_s(instance, definition) or not definition.FindAttribute(
            TDataStd_Name.GetID_s(), name
        ):
            raise ValueError("Aero X4 STEP occurrence has no named definition")
        component_id = name.Get().ToExtString()
        shape = tool.GetShape_s(instance)
        if component_id in occurrences or shape.IsNull():
            raise ValueError(f"Invalid Aero X4 STEP occurrence: {component_id}")
        occurrences[component_id] = Occurrence(
            shape, shape_bounds_mm(shape), count_brep_faces(shape),
            TopExp_Explorer(shape, TopAbs_SOLID).More(),
        )
    return occurrences


def unit_vector(vector) -> Vector:
    x, y, z = vector
    length = math.hypot(x, y, z)
    if not length:
        raise ValueError("Aero X4 approach vector cannot be zero")
    return (x / length, y / length, z / length)


def approach_candidates(node: dict) -> list[Vector]:
    explode = unit_vector(node["explodeDirection"])
    rotation = world_rotation(node.get("restRotationDeg", (0, 0, 0)))
    normals = []
    for interface in node.get("mountingInterfaces", []):
        normal = unit_vector(rotate_vector(rotation, interface["normalDirection"]))
        if sum(a * b for a, b in zip(normal, explode)) < 0:
            normal = tuple(-axis for axis in normal)
        normals.append(normal)
    if node["category"] == "wiring":
        return [explode]
    if node["id"] == "comp_base_plate_lower":
        return [UP]
    return list(dict.fromkeys([*normals, explode, UP]))


def to_cad_direction(world: Vector) -> Vector:
    x, y, z = world
    return (x, -z, y)


def swept_bounds_clear(moving: Bounds, fixed: Bounds, direction: Vector, start: float, end: float) -> bool:
    for low, high, obstacle_low, obstacle_high, velocity in zip(*moving, *fixed, direction):
        offset_start, offset_end = start * velocity, end * velocity
        if (
            high + max(offset_start, offset_end) <= obstacle_low + BOUND_TOLERANCE_MM
            or low + min(offset_start, offset_end) >= obstacle_high - BOUND_TOLERANCE_MM
        ):
            return True
    return False


def moved_shape(shape: TopoDS_Shape, direction: Vector, distance: float) -> TopoDS_Shape:
    motion = gp_Trsf()
    motion.SetTranslation(gp_Vec(*(distance * axis for axis in direction)))
    return shape.Moved(TopLoc_Location(motion))


def check_pair(
    moving: Occurrence, fixed: Occurrence, direction: Vector, start: float, end: float
) -> str:
    if swept_bounds_clear(moving.bounds, fixed.bounds, direction, start, end):
        return "clear"
    if moving.faces * fixed.faces > FACE_PAIR_LIMIT:
        return "review"

    middle = (start + end) / 2
    shape = moved_shape(moving.shape, direction, middle)
    extrema = BRepExtrema_DistShapeShape(shape, fixed.shape, Extrema_ExtFlag_MIN)
    if not extrema.IsDone():
        return "review"
    distance = extrema.Value()

    if distance > (end - start) / 2 + BOUND_TOLERANCE_MM and not extrema.InnerSolution():
        return "clear"
    if (
        (distance <= BOUND_TOLERANCE_MM or extrema.InnerSolution())
        and interference_volume_mm3(shape, fixed.shape) > INTERFERENCE_TOLERANCE_MM3
    ):
        return "interference"
    if end - start <= MIN_INTERVAL_MM:
        return "review"

    first = check_pair(moving, fixed, direction, start, middle)
    if first == "interference":
        return first
    second = check_pair(moving, fixed, direction, middle, end)
    if first == second == "clear":
        return "clear"
    return "interference" if second == "interference" else "review"


def check_track(
    current: Occurrence, remaining: dict[str, Occurrence], direction: Vector, distance_mm: float
) -> tuple[list[str], list[str]]:
    intersecting = []
    unresolved = []
    for other_id, other in remaining.items():
        try:
            result = check_pair(current, other, direction, 0.0, distance_mm)
        except RuntimeError:
            result = "review"
        if result == "interference":
            intersecting.append(other_id)
        elif result == "review":
            unresolved.append(other_id)
    return intersecting, unresolved


def path_report(nodes: dict, ordered_ids: list[str], occurrences: dict[str, Occurrence], motion: str) -> dict:
    paths = {}
    remaining = {cid: occurrences[cid] for cid in ordered_ids if cid in occurrences}
    for installed_count, cid in reversed(list(enumerate(ordered_ids))):
        node = nodes[cid]
        occurrence = remaining.pop(cid, None)
        distance_mm = max(25.0, min(100.0, node["explodeDistanceMeters"] * 1000))
        candidates = approach_candidates(node) if motion == "catalog" else [UP]
        tested = []
        for approach in candidates:
            report = {"axis": [-axis if axis else 0 for axis in approach], "approachMeters": distance_mm / 1000}
            if occurrence is None or not occurrence.has_solid:
                report["reason"] = "A complete solid STEP occurrence was unavailable."
            elif node["category"] == "wiring":
                report["reason"] = "The animation moves the complete routed harness. Flexible routing and connector access were not checked."
            elif len(remaining) != installed_count or any(not other.has_solid for other in remaining.values()):
                report["reason"] = "One or more already placed components lack solid STEP geometry."
            else:
                interfering, unresolved = check_track(occurrence, remaining, to_cad_direction(approach), distance_mm)
                report["intersecting"] = interfering
                report["unresolved"] = unresolved
                if interfering:
                    report["reason"] = "CAD detected interference with an already placed part during this motion."
                elif unresolved:
                    report["reason"] = "CAD could not establish continuous clearance from the already placed parts."
            tested.append(report)
            if "reason" not in report:
                break
        chosen = min(tested, key=lambda path: ("reason" in path, bool(path.get("intersecting"))))
        paths[cid] = {"chosen": chosen, "tested": tested}
    return paths


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("step", type=Path)
    parser.add_argument("pipeline_result", type=Path)
    parser.add_argument("order", type=Path)
    parser.add_argument("--motion", choices=["catalog", "overhead"], default="catalog")
    args = parser.parse_args()
    assembly = json.loads(args.pipeline_result.read_text())
    if assembly["archetypeId"] != "quadcopter_drone_v1":
        raise ValueError("Build guide CAD checks currently support Aero X4")
    nodes = {node["id"]: node for node in assembly["nodes"]}
    order = json.loads(args.order.read_text())
    if len(set(order)) != len(order) or any(cid not in nodes for cid in order):
        raise ValueError("Aero X4 guide order must contain unique, known component IDs")

    occurrences = read_occurrences(args.step)
    print(json.dumps({
        "paths": path_report(nodes, order, occurrences, args.motion),
        "footprintsMm": {
            cid: [occurrences[cid].bounds[1][axis] - occurrences[cid].bounds[0][axis] for axis in (0, 1)]
            for cid in order if cid in occurrences
        },
    }))


if __name__ == "__main__":
    main()
