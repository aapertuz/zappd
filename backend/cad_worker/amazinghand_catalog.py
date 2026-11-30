from __future__ import annotations

import argparse
import hashlib
import json
import math
import struct
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Reader, STEPControl_Writer
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS
from OCP.gp import gp_Trsf

from amazinghand_electronics import apply_amazinghand_electronics, prepare_amazinghand_board_fixtures
from cable_router import route_harness_for_node
from ingest_upstream_catalog import center_and_write_step


REPO_ROOT = Path(__file__).resolve().parents[2]
ARCHETYPE_ID = "amazinghand_v1"
SOURCE_COMMIT = "3e8241074df3436a3044ced4881e3bb2133aa725"
SOURCE_REPOSITORY = "https://github.com/pollen-robotics/AmazingHand"
SOURCE_ROOT = f"AmazingHand-{SOURCE_COMMIT}"
SOURCE_RAW_BASE = f"https://raw.githubusercontent.com/pollen-robotics/AmazingHand/{SOURCE_COMMIT}"
SOURCE_ARCHIVE_URL = f"https://github.com/pollen-robotics/AmazingHand/archive/{SOURCE_COMMIT}.zip"
SOURCE_ARCHIVE_SHA256 = "0a4ddf6ad476f4f9329d728c59a7f0a5065e914c8da7b61ebb3c109a36430573"
SOURCE_LICENSE = "CC-BY-4.0"
SOURCE_SOFTWARE_LICENSE = "Apache-2.0"
SOURCE_NAME = f"Pollen Robotics, AmazingHand at {SOURCE_COMMIT}"
MJCF_PATH = "Demo/AHSimulation/AHSimulation/AH_Right/mjcf/robot.xml"
KEYFRAME_PATH = "Demo/AHSimulation/AHSimulation/AH_Right/mjcf/keyframes.xml"
ASSET_DIRECTORY = "Demo/AHSimulation/AHSimulation/AH_Right/mjcf/assets"
SOURCE_STEP_PREFIX = "cad/step/"
ROOT_ID = "amazinghand_right_hand"
CATALOG_PATH = REPO_ROOT / "src" / "shared" / "domain" / "catalog" / "assemblies" / "amazinghand_v1.json"
SOURCE_DATA_CATALOG_PATH = REPO_ROOT / "src" / "shared" / "domain" / "data" / "amazinghand_v1.json"
APP_AXIS = np.array(
    [[1.0, 0.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, -1.0, 0.0, 0.0], [0.0, 0.0, 0.0, 1.0]],
    dtype=np.float64,
)
COLOR_BY_CATEGORY = {
    "hand_base": "#596c82",
    "hand_frame": "#337994",
    "finger_parts": "#4f7669",
    "linkage_parts": "#a77a37",
    "actuator": "#63697b",
}
MESH_TO_STEP = {
    "distal": "Amazing Hand Parts - Distal.step",
    "distal_shell": "Amazing Hand Parts - Distal_Shell.step",
    "finger_frame_1": "Amazing Hand Parts - Finger_Frame-1.step",
    "finger_frame_2": "Amazing Hand Parts - Finger_Frame-2.step",
    "gimbal": "Amazing Hand Parts - Gimbal.step",
    "link": "Amazing Hand Parts - Link.step",
    "proximal": "Amazing Hand Parts - Proximal.step",
    "proximal_shell": "Amazing Hand Parts - Proximal_Shell.step",
    "r_hand_plate": "Amazing Hand Parts - R-Hand_Plate.step",
    "r_wrist_interface": "Amazing Hand Parts - R-Wrist_Interface.step",
    "spacer": "BallJoint_Rod - Spacer.step",
}
MESH_CATEGORY = {
    "r_wrist_interface": "hand_base",
    "r_hand_plate": "hand_frame",
    "finger_frame_1": "hand_frame",
    "finger_frame_2": "hand_frame",
    "proximal": "finger_parts",
    "proximal_shell": "finger_parts",
    "distal": "finger_parts",
    "distal_shell": "finger_parts",
    "gimbal": "finger_parts",
    "link": "linkage_parts",
    "spacer": "linkage_parts",
}


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def _read_archive(archive_path: Path) -> tuple[zipfile.ZipFile, str]:
    archive = zipfile.ZipFile(archive_path)
    roots: set[str] = set()
    for info in archive.infolist():
        path = PurePosixPath(info.filename)
        if path.is_absolute() or ".." in path.parts:
            archive.close()
            raise ValueError(f"Unsafe source archive path: {info.filename}")
        if path.parts:
            roots.add(path.parts[0])
    if roots != {SOURCE_ROOT}:
        archive.close()
        raise ValueError(f"Expected source archive root {SOURCE_ROOT}, found {sorted(roots)}")
    return archive, f"{SOURCE_ROOT}/"


def _read_source_shape(source_bytes: bytes, source_name: str) -> tuple[Any, int, int, bool]:
    from tempfile import NamedTemporaryFile

    with NamedTemporaryFile(suffix=Path(source_name).suffix) as temporary:
        temporary.write(source_bytes)
        temporary.flush()
        reader = STEPControl_Reader()
        if reader.ReadFile(temporary.name) != IFSelect_RetDone:
            raise ValueError(f"Cannot read upstream STEP file {source_name}")
        reader.TransferRoots()
        shape = reader.OneShape()
    face_count = 0
    faces = TopExp_Explorer(shape, TopAbs_FACE)
    while faces.More():
        face_count += 1
        faces.Next()
    solid_count = 0
    solids = TopExp_Explorer(shape, TopAbs_SOLID)
    while solids.More():
        solid_count += 1
        solids.Next()
    return shape, face_count, solid_count, BRepCheck_Analyzer(shape).IsValid()


def _quaternion_matrix(value: str | None) -> np.ndarray:
    quaternion = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float64)
    if value is not None:
        quaternion = np.fromstring(value, sep=" ", dtype=np.float64)
    if len(quaternion) != 4 or not np.isfinite(quaternion).all():
        raise ValueError(f"Invalid MJCF quaternion: {value}")
    magnitude = float(np.linalg.norm(quaternion))
    if magnitude < 1e-12:
        raise ValueError(f"Zero-length MJCF quaternion: {value}")
    w, x, y, z = quaternion / magnitude
    matrix = np.eye(4, dtype=np.float64)
    matrix[:3, :3] = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    return matrix


def _translation_matrix(value: str | None) -> np.ndarray:
    matrix = np.eye(4, dtype=np.float64)
    if value is not None:
        translation = np.fromstring(value, sep=" ", dtype=np.float64)
        if len(translation) != 3 or not np.isfinite(translation).all():
            raise ValueError(f"Invalid MJCF position: {value}")
        matrix[:3, 3] = translation
    return matrix


def _stl_triangles(payload: bytes, source_name: str) -> tuple[np.ndarray, np.ndarray]:
    if len(payload) < 84:
        raise ValueError(f"Invalid STL source mesh {source_name}")
    triangle_count = struct.unpack_from("<I", payload, 80)[0]
    if len(payload) != 84 + triangle_count * 50:
        raise ValueError(f"Unsupported non-binary STL source mesh {source_name}")
    record = np.dtype([("normal", "<f4", (3,)), ("vertices", "<f4", (3, 3)), ("attribute", "<u2")])
    triangles = np.frombuffer(payload, dtype=record, offset=84)
    vertices = triangles["vertices"].reshape((-1, 3)).astype(np.float64)
    normals = np.repeat(triangles["normal"], 3, axis=0).astype(np.float64)
    if not np.isfinite(vertices).all() or not np.isfinite(normals).all():
        raise ValueError(f"Nonfinite STL source mesh {source_name}")
    return vertices, normals


def _step_transform(matrix_meters: np.ndarray) -> Any:
    rotation = matrix_meters[:3, :3]
    translation_mm = matrix_meters[:3, 3] * 1000.0
    transform = gp_Trsf()
    transform.SetValues(
        rotation[0, 0], rotation[0, 1], rotation[0, 2], translation_mm[0],
        rotation[1, 0], rotation[1, 1], rotation[1, 2], translation_mm[1],
        rotation[2, 0], rotation[2, 1], rotation[2, 2], translation_mm[2],
    )
    return transform


def _shape_bounds_mm(shape: Any) -> tuple[np.ndarray, np.ndarray]:
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, box, False, False)
    box.SetGap(0.0)
    low = box.CornerMin()
    high = box.CornerMax()
    return np.array([low.X(), low.Y(), low.Z()]), np.array([high.X(), high.Y(), high.Z()])


def _matrix_record(matrix: np.ndarray) -> str:
    return ",".join(f"{value:.12g}" for value in matrix.reshape(-1))


def _source_url(path: str) -> str:
    return f"{SOURCE_RAW_BASE}/{path.replace(' ', '%20')}"


def _node(
    node_id: str,
    parent_id: str | None,
    name: str,
    level: str,
    depth: int,
    category: str,
    source_path: str,
    source_sha256: str,
    rest_position: np.ndarray,
    dimensions_mm: np.ndarray,
    geometry: dict[str, Any],
    specifications: dict[str, Any],
) -> dict[str, Any]:
    return {
        "id": node_id,
        "parentId": parent_id,
        "name": name,
        "level": level,
        "depth": depth,
        "category": category,
        "colorHex": COLOR_BY_CATEGORY.get(category, "#64748b"),
        "dimensionsMm": [round(float(value), 2) for value in dimensions_mm],
        "restPositionMeters": [round(float(value), 6) for value in rest_position],
        "explodeDirection": [0.0, 0.0, 0.0],
        "explodeDistanceMeters": 0.0,
        "materialHint": "unspecified",
        "origin": "open_step_catalog",
        "spdxLicense": SOURCE_LICENSE,
        "sourceUrl": _source_url(source_path),
        "sourceName": SOURCE_NAME,
        "stepFixtureName": None,
        "geometry": geometry,
        "specifications": {
            "sourceSha256": source_sha256,
            "sourceOccurrencePath": source_path,
            "engineeringValidation": "Not established by source import",
            "geometryStatus": geometry["kind"],
            "sourceCoordinateFrame": "mjcf_z_up_meters_to_app_y_up_meters",
            **specifications,
        },
    }


def _body_slug(path: str) -> str:
    return "_".join(
        "_".join("".join(char.lower() if char.isalnum() else " " for char in part).split())
        for part in path.split("/")
    )


def _stable_path_token(path: str) -> str:
    slug = _body_slug(path)[:24]
    digest = _sha256(path.encode("utf-8"))[:16]
    return f"{slug}_{digest}"


def _body_node_id(body_path: str) -> str:
    return f"amazinghand_body_{_stable_path_token(body_path)}"


def _occurrence_node_id(body_path: str, geom_index: int) -> str:
    return f"amazinghand_occ_{_stable_path_token(body_path)}_geom_{geom_index}"


def _bbox_from_points(points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    if points.ndim != 2 or points.shape[1] != 3 or len(points) == 0:
        raise ValueError("Expected nonempty three-dimensional mesh points")
    return points.min(axis=0), points.max(axis=0)


def _build_catalog_from_archive(archive_path: Path) -> dict[str, Any]:
    archive_sha256 = _sha256(archive_path.read_bytes())
    if archive_sha256 != SOURCE_ARCHIVE_SHA256:
        raise ValueError(
            f"AmazingHand source archive SHA-256 mismatch: expected {SOURCE_ARCHIVE_SHA256}, got {archive_sha256}"
        )

    archive, prefix = _read_archive(archive_path)
    try:
        readme_bytes = archive.read(f"{prefix}README.md")
        readme = readme_bytes.decode("utf-8")
        if "Creative Commons Attribution 4.0 International License" not in readme:
            raise ValueError("AmazingHand source does not declare the expected mechanical design license")
        license_bytes = archive.read(f"{prefix}LICENSE")
        if b"Apache License" not in license_bytes or b"Version 2.0" not in license_bytes:
            raise ValueError("AmazingHand source archive does not contain the expected software license")

        robot_path = f"{prefix}{MJCF_PATH}"
        robot_bytes = archive.read(robot_path)
        robot = ET.fromstring(robot_bytes)
        visual_assets: dict[str, str] = {}
        for mesh in robot.findall("./asset/mesh"):
            file_path = mesh.get("file")
            if file_path is None or Path(file_path).suffix.casefold() != ".stl":
                continue
            mesh_name = mesh.get("name") or Path(file_path).stem
            if mesh_name in visual_assets:
                raise ValueError(f"Duplicate AmazingHand MJCF mesh name: {mesh_name}")
            visual_assets[mesh_name] = f"{ASSET_DIRECTORY}/{file_path}"

        source_steps = {
            member[len(prefix):]: member
            for member in archive.namelist()
            if member.startswith(f"{prefix}{SOURCE_STEP_PREFIX}") and member.lower().endswith(".step")
        }
        if len(source_steps) != 20:
            raise ValueError(f"Expected 20 STEP source files, found {len(source_steps)}")

        step_shapes: dict[str, tuple[Any, str, int, int]] = {}
        for mesh_name, step_name in MESH_TO_STEP.items():
            source_path = f"{SOURCE_STEP_PREFIX}{step_name}"
            if source_path not in source_steps:
                raise ValueError(f"Missing pinned STEP source for MJCF mesh {mesh_name}: {source_path}")
            payload = archive.read(source_steps[source_path])
            shape, face_count, solid_count, valid = _read_source_shape(payload, step_name)
            if not valid or face_count < 4 or solid_count < 1:
                raise ValueError(f"Invalid source STEP geometry mapped to MJCF mesh {mesh_name}")
            step_shapes[mesh_name] = (shape, source_path, _sha256(payload), face_count)

        nodes: list[dict[str, Any]] = []
        root = _node(
            ROOT_ID,
            None,
            "AmazingHand right hand",
            "project",
            0,
            "hand_base",
            MJCF_PATH,
            _sha256(robot_bytes),
            np.zeros(3),
            np.zeros(3),
            {"kind": "assembly"},
            {"mjcfRootPath": "worldbody", "assemblyPose": "reference pose"},
        )
        nodes.append(root)
        body_nodes: dict[str, dict[str, Any]] = {}
        component_bounds: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        component_ids_by_mesh: dict[str, list[str]] = {}
        occurrence_index = 0

        def visit_body(body: ET.Element, parent_path: str, parent_matrix: np.ndarray, depth: int) -> None:
            nonlocal occurrence_index
            body_name = body.get("name")
            if body_name is None:
                raise ValueError("AmazingHand MJCF body lacks a stable name")
            body_path = f"{parent_path}/{body_name}" if parent_path else body_name
            body_matrix = parent_matrix @ _translation_matrix(body.get("pos")) @ _quaternion_matrix(body.get("quat"))
            app_body_matrix = APP_AXIS @ body_matrix
            body_id = _body_node_id(body_path)
            body_node = _node(
                body_id,
                _body_node_id(parent_path) if parent_path else ROOT_ID,
                body_name,
                "subsystem",
                depth,
                "hand_base" if depth == 1 else "hand_frame",
                MJCF_PATH,
                _sha256(robot_bytes),
                app_body_matrix[:3, 3],
                np.zeros(3),
                {"kind": "assembly"},
                {"mjcfBodyPath": body_path},
            )
            nodes.append(body_node)
            body_nodes[body_path] = body_node

            for geom_index, geom in enumerate(body.findall("geom")):
                if geom.get("class") != "visual" or geom.get("type") != "mesh":
                    continue
                mesh_name = geom.get("mesh")
                if mesh_name not in visual_assets:
                    raise ValueError(f"MJCF visual geom references an unknown mesh: {mesh_name}")
                mesh_path = visual_assets[mesh_name]
                mesh_bytes = archive.read(f"{prefix}{mesh_path}")
                vertices, normals = _stl_triangles(mesh_bytes, mesh_path)
                geom_matrix = (
                    body_matrix
                    @ _translation_matrix(geom.get("pos"))
                    @ _quaternion_matrix(geom.get("quat"))
                )
                app_matrix = APP_AXIS @ geom_matrix
                app_vertices = (app_matrix[:3, :3] @ vertices.T).T + app_matrix[:3, 3]
                low, high = _bbox_from_points(app_vertices)
                center = (low + high) / 2
                dimensions = (high - low) * 1000
                category = MESH_CATEGORY.get(mesh_name, "actuator")
                source_path = f"{robot_path.removeprefix(prefix)}#/{body_path}/geom[{geom_index}]"
                component_id = _occurrence_node_id(body_path, geom_index)
                source_geometry = {"kind": "available", "role": "solid"}
                specs: dict[str, Any] = {
                    "mjcfBodyPath": body_path,
                    "mjcfGeomIndex": geom_index,
                    "sourceMeshName": mesh_name,
                    "sourceMeshPath": mesh_path,
                    "sourceMeshSha256": _sha256(mesh_bytes),
                    "mjcfWorldTransform": _matrix_record(app_matrix),
                    "poseSource": "MJCF robot.xml body and visual geom transforms at reference pose",
                }
                if mesh_name in step_shapes:
                    shape, cad_path, cad_sha256, face_count = step_shapes[mesh_name]
                    transformed_shape = BRepBuilderAPI_Transform(
                        shape, _step_transform(geom_matrix), True
                    ).Shape()
                    low_mm, high_mm = _shape_bounds_mm(transformed_shape)
                    dims_step = high_mm - low_mm
                    center_step = (low_mm + high_mm) / 2
                    center_app = np.array([center_step[0], center_step[2], -center_step[1]]) / 1000
                    dims_app = np.array([dims_step[0], dims_step[2], dims_step[1]])
                    if np.max(np.abs(dims_app - dimensions)) > 0.1 or np.max(np.abs(center_app - center)) > 0.0001:
                        raise ValueError(
                            f"MJCF mesh and STEP occurrence diverge for {mesh_name} at {body_path}/geom[{geom_index}]: dimensions {dims_app.tolist()} vs {dimensions.tolist()}, centers {center_app.tolist()} vs {center.tolist()}"
                        )
                    source_path = cad_path
                    source_sha = cad_sha256
                    specs.update(
                        {
                            "sourceSha256": cad_sha256,
                            "sourceCadPath": cad_path,
                            "sourceCadSha256": cad_sha256,
                            "sourceMeshSha256": _sha256(mesh_bytes),
                            "brepFaces": face_count,
                            "sourceMeshStepAlignmentMaxMm": round(float(np.max(np.abs(dims_app - dimensions))), 5),
                            "geometryDetail": "solid",
                        }
                    )
                else:
                    source_sha = _sha256(mesh_bytes)
                    source_geometry = {
                        "kind": "visual_only",
                        "cadRejectionReason": "No corresponding STEP solid is included in the pinned source CAD set",
                        "sourceUrl": _source_url(mesh_path),
                        "archiveSha256": archive_sha256,
                        "memberPath": mesh_path,
                        "sha256": source_sha,
                        "spdxLicense": SOURCE_LICENSE,
                        "sourceOccurrencePath": f"{body_path}/geom[{geom_index}]",
                        "sourceCoordinateFrame": "assembly_y_up_millimeters",
                    }
                    specs.update(
                        {
                            "sourceSha256": source_sha,
                            "geometryDetail": "visual_only_source_stl_no_mapped_step_solid",
                        }
                    )
                component = _node(
                    component_id,
                    body_id,
                    mesh_name.replace("_", " "),
                    "component",
                    depth + 1,
                    category,
                    source_path,
                    source_sha,
                    center,
                    dimensions,
                    source_geometry,
                    specs,
                )
                nodes.append(component)
                component_bounds[component_id] = (low, high)
                component_ids_by_mesh.setdefault(mesh_name, []).append(component_id)
                occurrence_index += 1

            for child in body.findall("body"):
                visit_body(child, body_path, body_matrix, depth + 1)

        worldbody = robot.find("worldbody")
        if worldbody is None:
            raise ValueError("AmazingHand MJCF has no worldbody")
        for body in worldbody.findall("body"):
            visit_body(body, "", np.eye(4, dtype=np.float64), 1)
        if occurrence_index == 0:
            raise ValueError("AmazingHand MJCF has no visual mesh occurrences")

        nodes_by_id = {node["id"]: node for node in nodes}
        descendant_bounds: dict[str, list[tuple[np.ndarray, np.ndarray]]] = {}
        for component_id, bounds in component_bounds.items():
            parent_id = nodes_by_id[component_id]["parentId"]
            while parent_id is not None:
                descendant_bounds.setdefault(parent_id, []).append(bounds)
                parent_id = nodes_by_id[parent_id]["parentId"]
        for node_id, bounds in descendant_bounds.items():
            low = np.min(np.stack([bound[0] for bound in bounds]), axis=0)
            high = np.max(np.stack([bound[1] for bound in bounds]), axis=0)
            node = nodes_by_id[node_id]
            node["dimensionsMm"] = [round(float(value), 2) for value in (high - low) * 1000]
            if node_id == ROOT_ID:
                node["restPositionMeters"] = [round(float(value), 6) for value in (low + high) / 2]

        for node in nodes:
            if node["level"] != "component":
                continue
            parent = nodes_by_id[node["parentId"]]
            delta = np.array(node["restPositionMeters"]) - np.array(parent["restPositionMeters"])
            distance = float(np.linalg.norm(delta))
            if distance < 1e-6:
                angle = (len(node["id"]) % 17) * 2.399963229728653
                delta = np.array([math.cos(angle), 0.35, math.sin(angle)])
                distance = float(np.linalg.norm(delta))
            node["explodeDirection"] = [round(float(value / distance), 9) for value in delta]
            node["explodeDistanceMeters"] = round(
                max(0.018, min(0.06, float(max(node["dimensionsMm"])) / 4000)), 6
            )

        ids = [node["id"] for node in nodes]
        if len(set(ids)) != len(ids):
            raise ValueError("AmazingHand MJCF occurrence paths do not produce unique stable IDs")
        component_count = sum(node["level"] == "component" for node in nodes)
        if component_count != occurrence_index:
            raise ValueError("AmazingHand occurrence count differs from the imported MJCF mesh count")
        keyframe_bytes = archive.read(f"{prefix}{KEYFRAME_PATH}")
        return {
            "semantics": "source_inspection",
            "archetypeId": ARCHETYPE_ID,
            "title": "AmazingHand assembled right hand",
            "summary": "Right-hand visual assembly placed from Pollen Robotics MJCF body and geom transforms. STEP-backed occurrences use pinned source solids; remaining source mesh occurrences are visual only. Assembly guide attribution is preserved. Engineering validation and powered kinematics are not established.",
            "keywords": ["amazinghand", "amazing hand", "amazing hand cad", "pollen robotics amazinghand", "pollen robotics hand", "right hand", "robotic hand"],
            "rootNodeId": ROOT_ID,
            "nodes": nodes,
            "relationships": [],
            "assemblySteps": [],
            "sourceCommit": SOURCE_COMMIT,
            "sourceRepository": SOURCE_REPOSITORY,
            "sourceArchiveSha256": archive_sha256,
            "sourceLicense": SOURCE_LICENSE,
            "softwareLicense": SOURCE_SOFTWARE_LICENSE,
            "sourceAssembly": {
                "kind": "mjcf_assembled_right_hand",
                "mjcfReference": MJCF_PATH,
                "keyframeReference": KEYFRAME_PATH,
                "keyframeSha256": _sha256(keyframe_bytes),
                "visualOccurrenceCount": occurrence_index,
                "stepBackedOccurrenceCount": sum(len(values) for mesh, values in component_ids_by_mesh.items() if mesh in step_shapes),
                "visualOnlyOccurrenceCount": sum(len(values) for mesh, values in component_ids_by_mesh.items() if mesh not in step_shapes),
                "distinctSourceStepMeshes": sorted(step_shapes),
                "excludedRightHandParts": [
                    "Palm and top shells lack MJCF placements and are excluded from the default scene",
                    "Left-hand alternatives, assembly tooling, and SO-ARM interface are not right-hand simulation occurrences",
                ],
                "placementStatus": "MJCF source body and visual geom transforms composed into the application frame",
            },
            "coordinateMapping": "MJCF Z-up meters converted to application Y-up meters by [x, z, -y]; source STEP coordinates are verified against their pinned STL counterpart before occurrence placement.",
            "inspectionLayout": {"kind": "source_mjcf_assembled_pose"},
        }
    finally:
        archive.close()


def _load_catalog(catalog_path: Path) -> dict[str, Any]:
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    if "sourceCommit" not in catalog and SOURCE_DATA_CATALOG_PATH.is_file():
        source_metadata = json.loads(SOURCE_DATA_CATALOG_PATH.read_text(encoding="utf-8"))
        for field in (
            "sourceCommit",
            "sourceRepository",
            "sourceArchiveSha256",
            "sourceLicense",
            "softwareLicense",
            "sourceAssembly",
            "coordinateMapping",
            "inspectionLayout",
        ):
            if field in source_metadata and field not in catalog:
                catalog[field] = source_metadata[field]
    return catalog


def prepare_pinned_source(
    archive_path: Path,
    cache_dir: Path,
    catalog_path: Path = CATALOG_PATH,
) -> dict[str, Any]:
    catalog = _load_catalog(catalog_path)
    if catalog.get("archetypeId") != ARCHETYPE_ID or catalog.get("sourceCommit") != SOURCE_COMMIT:
        raise ValueError("AmazingHand catalog is not pinned to the supported source commit")
    archive_sha256 = _sha256(archive_path.read_bytes())
    if archive_sha256 != catalog.get("sourceArchiveSha256") or archive_sha256 != SOURCE_ARCHIVE_SHA256:
        raise ValueError("AmazingHand source archive SHA-256 does not match the pinned catalog")

    prepare_amazinghand_board_fixtures(catalog, cache_dir)
    archive, prefix = _read_archive(archive_path)
    try:
        step_members = {
            member[len(prefix):]: member
            for member in archive.namelist()
            if member.startswith(f"{prefix}{SOURCE_STEP_PREFIX}") and member.lower().endswith(".step")
        }
        if len(step_members) != 20:
            raise ValueError(f"Expected 20 pinned STEP inputs, found {len(step_members)}")
        cache_dir.mkdir(parents=True, exist_ok=True)
        mesh_cache = cache_dir / "amazinghand_source_meshes"
        mesh_cache.mkdir(parents=True, exist_ok=True)
        step_payloads: dict[str, bytes] = {}
        for node in catalog["nodes"]:
            if node["level"] != "component":
                continue
            if node["origin"] == "kicad_pcb_step":
                continue
            if node["origin"] == "procedural_harness":
                route_harness_for_node(node, catalog, cache_dir)
                continue
            specifications = node["specifications"]
            if node["geometry"]["kind"] == "visual_only":
                mesh_path = specifications["sourceMeshPath"]
                payload = archive.read(f"{prefix}{mesh_path}")
                if _sha256(payload) != specifications["sourceMeshSha256"]:
                    raise ValueError(f"AmazingHand source STL SHA-256 mismatch for {mesh_path}")
                (mesh_cache / Path(mesh_path).name).write_bytes(payload)
                continue
            source_path = specifications["sourceCadPath"]
            payload = step_payloads.get(source_path)
            if payload is None:
                payload = archive.read(f"{prefix}{source_path}")
                if _sha256(payload) != specifications["sourceCadSha256"]:
                    raise ValueError(f"AmazingHand STEP SHA-256 mismatch for {source_path}")
                step_payloads[source_path] = payload
            shape, face_count, solid_count, brep_valid = _read_source_shape(payload, source_path)
            if not brep_valid or face_count < 4 or solid_count < 1:
                raise ValueError(f"AmazingHand source STEP topology changed for {source_path}")
            matrix = np.fromstring(specifications["mjcfWorldTransform"], sep=",").reshape((4, 4))
            source_matrix = np.linalg.inv(APP_AXIS) @ matrix
            transformed_shape = BRepBuilderAPI_Transform(
                shape, _step_transform(source_matrix), True
            ).Shape()
            fixture_name = f"{node['id']}.step"
            metadata = center_and_write_step(transformed_shape, cache_dir / fixture_name)
            actual_dimensions_app = np.array(
                [metadata["dimensionsMm"][0], metadata["dimensionsMm"][2], metadata["dimensionsMm"][1]]
            )
            if np.max(np.abs(actual_dimensions_app - np.array(node["dimensionsMm"]))) > 0.1:
                raise ValueError(f"AmazingHand STEP occurrence dimensions changed for {node['id']}")
            if np.max(np.abs(np.array(metadata["restPositionMeters"]) - np.array(node["restPositionMeters"]))) > 0.0001:
                raise ValueError(f"AmazingHand STEP occurrence pose changed for {node['id']}")
            node["stepFixtureName"] = fixture_name
            node["expectedStepSha256"] = metadata["stepSha256"]
            node["specifications"]["expectedStepSha256"] = metadata["stepSha256"]
    finally:
        archive.close()
    return catalog


def download_pinned_archive(destination: Path) -> Path:
    if destination.exists() and _sha256(destination.read_bytes()) == SOURCE_ARCHIVE_SHA256:
        return destination
    destination.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(
        SOURCE_ARCHIVE_URL,
        headers={"User-Agent": "zappd-cad-ingestor/1.0", "Accept": "application/zip"},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        destination.write_bytes(response.read())
    if _sha256(destination.read_bytes()) != SOURCE_ARCHIVE_SHA256:
        raise ValueError("Downloaded AmazingHand archive does not match the pinned SHA-256")
    return destination


def main() -> int:
    parser = argparse.ArgumentParser(description="Import the pinned AmazingHand right-hand MJCF assembly")
    parser.add_argument("--archive", required=True)
    parser.add_argument("--catalog-out", default=str(CATALOG_PATH))
    parser.add_argument("--cache-dir", default=str(REPO_ROOT / "backend" / "data" / "open_step_cache"))
    args = parser.parse_args()
    catalog = _build_catalog_from_archive(Path(args.archive))
    catalog_path = Path(args.catalog_out)
    catalog_path.parent.mkdir(parents=True, exist_ok=True)
    catalog_path.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"archetypeId": ARCHETYPE_ID, "nodes": len(catalog["nodes"]), "components": sum(node["level"] == "component" for node in catalog["nodes"]), "catalog": str(catalog_path)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
