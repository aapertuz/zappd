import sys
from pathlib import Path

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.gp import gp_Pnt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aero_build_guide import Occurrence, approach_candidates, check_pair, to_cad_direction
from geometry_pipeline import shape_bounds_mm


def box(start: tuple[float, float, float], size: float) -> Occurrence:
    shape = BRepPrimAPI_MakeBox(gp_Pnt(*start), size, size, size).Shape()
    return Occurrence(shape, shape_bounds_mm(shape), 6, True)


def test_swept_path_checks_between_clear_endpoints() -> None:
    moving = box((-4, 0, 0), 1)
    obstacle = box((0, 0, 0), 1)
    assert check_pair(moving, obstacle, (1, 0, 0), 0, 8) == "interference"
    assert check_pair(moving, obstacle, (-1, 0, 0), 0, 8) == "clear"


def test_touching_assembly_surfaces_can_move_apart() -> None:
    moving = box((0, 0, 1), 1)
    obstacle = box((0, 0, 0), 1)
    assert check_pair(moving, obstacle, (0, 0, 1), 0, 8) == "clear"


def test_mating_axes_are_rotated_and_converted_to_step_coordinates() -> None:
    node = {
        "id": "board",
        "category": "electronics",
        "explodeDirection": [0, 0, -1],
        "restRotationDeg": [0, 90, 0],
        "mountingInterfaces": [{"normalDirection": [1, 0, 0]}],
    }
    direction = to_cad_direction(approach_candidates(node)[0])
    assert abs(direction[0]) < 1e-12
    assert direction[1] == 1
    assert direction[2] == 0
