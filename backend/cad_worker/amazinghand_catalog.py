from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer

from ingest_upstream_catalog import center_and_write_step, exact_bounds_mm


REPO_ROOT = Path(__file__).resolve().parents[2]
ARCHETYPE_ID = "amazinghand_v1"
SOURCE_COMMIT = "3e8241074df3436a3044ced4881e3bb2133aa725"
SOURCE_REPOSITORY = "https://github.com/pollen-robotics/AmazingHand"
SOURCE_ROOT = f"AmazingHand-{SOURCE_COMMIT}"
SOURCE_RAW_BASE = f"https://raw.githubusercontent.com/pollen-robotics/AmazingHand/{SOURCE_COMMIT}"
SOURCE_ARCHIVE_URL = f"https://github.com/pollen-robotics/AmazingHand/archive/{SOURCE_COMMIT}.zip"
SOURCE_ARCHIVE_SHA256 = "0a4ddf6ad476f4f9329d728c59a7f0a5065e914c8da7b61ebb3c109a36430573"
SOURCE_LICENSE = "CC-BY-4.0"
SOURCE_NAME = f"Pollen Robotics, AmazingHand at {SOURCE_COMMIT}"
SOURCE_STEP_PREFIX = "cad/step/"
EXPECTED_STEP_COUNT = 20
CATALOG_PATH = REPO_ROOT / "src" / "shared" / "domain" / "data" / "amazinghand_v1.json"
ROOT_ID = "amazinghand_source_parts"
GROUPS = {
    "hand_base": ("amazinghand_group_hand_base", "Base and wrist interfaces"),
    "hand_frame": ("amazinghand_group_hand_frame", "Hand plates and shells"),
    "finger_parts": ("amazinghand_group_finger_parts", "Finger parts"),
    "linkage_parts": ("amazinghand_group_linkage_parts", "Linkage parts"),
    "other_parts": ("amazinghand_group_other_parts", "Other STEP parts"),
}
COLOR_BY_CATEGORY = {
    "hand_base": "#64748b",
    "hand_frame": "#4f87a8",
    "finger_parts": "#668c87",
    "linkage_parts": "#aa8751",
    "other_parts": "#777989",
}
LAYOUT_COLUMNS = 4
LAYOUT_GAP_MM = 24.0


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
    faces = TopExp_Explorer(shape, TopAbs_FACE)
    face_count = 0
    while faces.More():
        face_count += 1
        faces.Next()
    solids = TopExp_Explorer(shape, TopAbs_SOLID)
    solid_count = 0
    while solids.More():
        solid_count += 1
        solids.Next()
    return shape, face_count, solid_count, BRepCheck_Analyzer(shape).IsValid()


def _category_for_source(source_name: str) -> str:
    name = source_name.casefold()
    if "base" in name or "wrist_interface" in name or "so-arm_interface" in name:
        return "hand_base"
    if "shell" in name or "hand_plate" in name:
        return "hand_frame"
    if "proximal" in name or "distal" in name or "finger_frame" in name:
        return "finger_parts"
    if "link" in name or "gimbal" in name or "balljoint" in name:
        return "linkage_parts"
    return "other_parts"


def _inspection_positions(
    source_parts: list[dict[str, Any]],
) -> dict[str, list[float]]:
    positions: dict[str, list[float]] = {}
    parts_by_category = {
        category: [part for part in source_parts if part["category"] == category]
        for category in GROUPS
    }
    group_cursor_z_mm = 0.0
    for category in GROUPS:
        parts = parts_by_category[category]
        if not parts:
            continue
        row_heights = [
            max(part["dimensionsMm"][1] for part in parts[row:row + LAYOUT_COLUMNS])
            for row in range(0, len(parts), LAYOUT_COLUMNS)
        ]
        group_height = sum(row_heights) + LAYOUT_GAP_MM * max(len(row_heights) - 1, 0)
        row_z = group_cursor_z_mm - group_height / 2
        for row_index, row_start in enumerate(range(0, len(parts), LAYOUT_COLUMNS)):
            row_parts = parts[row_start:row_start + LAYOUT_COLUMNS]
            row_width = sum(part["dimensionsMm"][0] for part in row_parts)
            row_width += LAYOUT_GAP_MM * max(len(row_parts) - 1, 0)
            cursor_x = -row_width / 2
            row_height = row_heights[row_index]
            for part in row_parts:
                width_mm, height_mm, _ = part["dimensionsMm"]
                positions[part["id"]] = [
                    round((cursor_x + width_mm / 2) / 1000, 6),
                    0.0,
                    round((row_z + row_height / 2) / 1000, 6),
                ]
                cursor_x += width_mm + LAYOUT_GAP_MM
            row_z += row_height + LAYOUT_GAP_MM
        group_cursor_z_mm -= group_height + LAYOUT_GAP_MM * 2
    return positions


def _set_inspection_bounds(
    nodes: list[dict[str, Any]],
    positions: dict[str, list[float]],
) -> None:
    by_id = {node["id"]: node for node in nodes}
    parts_by_category = {
        category: [
            node
            for node in nodes
            if node["level"] == "component" and node["category"] == category
        ]
        for category in GROUPS
    }

    def apply_bounds(target: dict[str, Any], parts: list[dict[str, Any]]) -> None:
        mins = [float("inf"), float("inf"), float("inf")]
        maxs = [float("-inf"), float("-inf"), float("-inf")]
        for part in parts:
            center = positions[part["id"]]
            for axis in range(3):
                half_extent = part["dimensionsMm"][axis] / 2000
                mins[axis] = min(mins[axis], center[axis] - half_extent)
                maxs[axis] = max(maxs[axis], center[axis] + half_extent)
        target["restPositionMeters"] = [
            round((mins[axis] + maxs[axis]) / 2, 6) for axis in range(3)
        ]
        target["dimensionsMm"] = [
            round((maxs[axis] - mins[axis]) * 1000, 2) for axis in range(3)
        ]

    for category, (group_id, _) in GROUPS.items():
        if not parts_by_category[category]:
            continue
        apply_bounds(by_id[group_id], parts_by_category[category])
    apply_bounds(by_id[ROOT_ID], [part for parts in parts_by_category.values() for part in parts])


def _group_node(
    node_id: str,
    parent_id: str | None,
    name: str,
    level: str,
    depth: int,
    category: str,
    source_path: str,
    source_sha256: str,
    source_license: str,
) -> dict[str, Any]:
    return {
        "id": node_id,
        "parentId": parent_id,
        "name": name,
        "level": level,
        "depth": depth,
        "category": category,
        "colorHex": COLOR_BY_CATEGORY.get(category, "#64748b"),
        "dimensionsMm": [0.0, 0.0, 0.0],
        "restPositionMeters": [0.0, 0.0, 0.0],
        "explodeDirection": [0.0, 0.0, 0.0],
        "explodeDistanceMeters": 0.0,
        "materialHint": "unspecified",
        "origin": "open_step_catalog",
        "spdxLicense": source_license,
        "sourceUrl": f"{SOURCE_RAW_BASE}/{source_path}",
        "sourceName": SOURCE_NAME,
        "stepFixtureName": None,
        "geometry": {"kind": "assembly"},
        "specifications": {
            "sourceSha256": source_sha256,
            "sourceOccurrencePath": source_path,
            "engineeringValidation": "Not established by source import",
            "geometryStatus": "assembly",
            "sourceCoordinateFrame": "source_step_z_up_millimeters",
        },
    }


def _build_catalog_from_archive(archive_path: Path) -> dict[str, Any]:
    archive_sha256 = _sha256(archive_path.read_bytes())
    if archive_sha256 != SOURCE_ARCHIVE_SHA256:
        raise ValueError(
            f"AmazingHand source archive SHA-256 mismatch: expected {SOURCE_ARCHIVE_SHA256}, got {archive_sha256}"
        )

    archive, prefix = _read_archive(archive_path)
    try:
        readme_path = "README.md"
        readme_bytes = archive.read(f"{prefix}{readme_path}")
        readme = readme_bytes.decode("utf-8")
        if "Creative Commons Attribution 4.0 International License" not in readme:
            raise ValueError("AmazingHand source does not declare the expected mechanical design license")
        license_bytes = archive.read(f"{prefix}LICENSE")
        if b"Apache License" not in license_bytes or b"Version 2.0" not in license_bytes:
            raise ValueError("AmazingHand source archive does not contain the expected software license")

        step_members = sorted(
            member
            for member in archive.namelist()
            if member.startswith(f"{prefix}{SOURCE_STEP_PREFIX}") and member.lower().endswith(".step")
        )
        if len(step_members) != EXPECTED_STEP_COUNT:
            raise ValueError(f"Expected {EXPECTED_STEP_COUNT} STEP source files, found {len(step_members)}")
        active_categories = {
            _category_for_source(PurePosixPath(member).name) for member in step_members
        }
        nodes = [
            _group_node(
                ROOT_ID,
                None,
                "AmazingHand CAD parts",
                "project",
                0,
                "assembly",
                readme_path,
                _sha256(readme_bytes),
                SOURCE_LICENSE,
            )
        ]
        group_nodes: dict[str, dict[str, Any]] = {}
        for category, (group_id, group_name) in GROUPS.items():
            if category not in active_categories:
                continue
            group = _group_node(
                group_id,
                ROOT_ID,
                group_name,
                "subsystem",
                1,
                category,
                readme_path,
                _sha256(readme_bytes),
                SOURCE_LICENSE,
            )
            nodes.append(group)
            group_nodes[category] = group

        source_parts: list[dict[str, Any]] = []
        for member in step_members:
            source_path = member[len(prefix):]
            source_name = PurePosixPath(source_path).name
            source_stem = Path(source_name).stem
            slug = "_".join(part for part in "".join(char.lower() if char.isalnum() else " " for char in source_stem).split())
            node_id = f"amazinghand_part_{slug}"
            category = _category_for_source(source_name)
            payload = archive.read(member)
            shape, face_count, solid_count, brep_valid = _read_source_shape(payload, source_name)
            bounds_min, bounds_max = exact_bounds_mm(shape)
            raw_dimensions = [bounds_max[0] - bounds_min[0], bounds_max[1] - bounds_min[1], bounds_max[2] - bounds_min[2]]
            dimensions_mm = [round(raw_dimensions[0], 2), round(raw_dimensions[2], 2), round(raw_dimensions[1], 2)]
            source_center_meters = [
                (bounds_min[0] + bounds_max[0]) / 2000,
                (bounds_min[2] + bounds_max[2]) / 2000,
                -(bounds_min[1] + bounds_max[1]) / 2000,
            ]
            available = brep_valid and face_count >= 4 and solid_count > 0
            fixture_name = f"amazinghand_{slug}.step" if available else None
            geometry = {"kind": "available", "role": "solid"} if available else {
                "kind": "unavailable",
                "reason": (
                    "Source STEP topology is invalid"
                    if not brep_valid
                    else "Source STEP does not contain a valid solid with sufficient geometric detail"
                ),
            }
            node = {
                "id": node_id,
                "parentId": group_nodes[category]["id"],
                "name": source_stem.replace("_", " ").replace("-", " ").strip(),
                "level": "component",
                "depth": 2,
                "category": category,
                "colorHex": COLOR_BY_CATEGORY[category],
                "dimensionsMm": dimensions_mm,
                "restPositionMeters": [0.0, 0.0, 0.0],
                "explodeDirection": [0.0, 0.0, 0.0],
                "explodeDistanceMeters": 0.0,
                "materialHint": "unspecified",
                "origin": "open_step_catalog",
                "spdxLicense": SOURCE_LICENSE,
                "sourceUrl": f"{SOURCE_RAW_BASE}/{source_path.replace(' ', '%20')}",
                "sourceName": SOURCE_NAME,
                "stepFixtureName": fixture_name,
                "geometry": geometry,
                "specifications": {
                    "sourceSha256": _sha256(payload),
                    "sourceOccurrencePath": source_path,
                    "sourceCoordinateFrame": "source_step_z_up_millimeters",
                    "inspectionLayout": "spaced_parts_collection_not_assembly",
                    "sourceCenterAppXMm": round(source_center_meters[0] * 1000, 3),
                    "sourceCenterAppYMm": round(source_center_meters[1] * 1000, 3),
                    "sourceCenterAppZMm": round(source_center_meters[2] * 1000, 3),
                    "brepFaces": face_count,
                    "brepSolids": solid_count,
                    "geometryStatus": geometry["kind"],
                    "geometryDetail": geometry.get("role", geometry.get("reason", "")),
                },
            }
            source_parts.append(node)

        positions = _inspection_positions(source_parts)
        for node in source_parts:
            node["restPositionMeters"] = positions[node["id"]]
            node["explodeDistanceMeters"] = max(0.025, min(0.12, max(node["dimensionsMm"]) / 2000))
            nodes.append(node)
        _set_inspection_bounds(nodes, positions)
        nodes_by_id = {node["id"]: node for node in nodes}
        for node in source_parts:
            position = positions[node["id"]]
            group_position = nodes_by_id[node["parentId"]]["restPositionMeters"]
            delta = [position[axis] - group_position[axis] for axis in range(3)]
            distance = sum(value * value for value in delta) ** 0.5
            node["explodeDirection"] = (
                [value / distance for value in delta]
                if distance > 0.000001
                else [0.0, 1.0, 0.0]
            )

        if len({node["id"] for node in nodes}) != len(nodes):
            raise ValueError("AmazingHand source STEP part names do not produce unique stable IDs")
        return {
            "semantics": "source_inspection",
            "archetypeId": ARCHETYPE_ID,
            "title": "AmazingHand source parts inspection",
            "summary": "Pinned Pollen Robotics STEP parts shown in a spaced inspection layout. The source provides part files but no STEP occurrence assembly; layout positions are not assembled placements. Engineering validation and assembly instructions are not established.",
            "keywords": ["amazinghand", "amazing hand", "amazing hand cad", "pollen robotics amazinghand", "pollen robotics hand", "pollen robotics", "hand cad"],
            "rootNodeId": ROOT_ID,
            "nodes": nodes,
            "relationships": [],
            "assemblySteps": [],
            "sourceCommit": SOURCE_COMMIT,
            "sourceRepository": SOURCE_REPOSITORY,
            "sourceArchiveSha256": archive_sha256,
            "sourceLicense": SOURCE_LICENSE,
            "softwareLicense": "Apache-2.0",
            "sourceAssembly": {
                "kind": "parts_collection",
                "stepPartCount": len(source_parts),
                "mjcfReference": "Demo/AHSimulation/AHSimulation/AH_Right/mjcf/robot.xml",
                "placementStatus": "Not imported. MJCF visual geometry includes repeated articulated STL occurrences without one-to-one STEP occurrences.",
            },
            "coordinateMapping": "Inspection layout uses STEP Z-up millimeters converted to application Y-up meters as [x, z, -y]; component layout positions are not source assembly placements.",
            "inspectionLayout": {
                "kind": "spaced_parts_collection_not_assembly",
                "columns": LAYOUT_COLUMNS,
                "gapMm": LAYOUT_GAP_MM,
            },
        }
    finally:
        archive.close()


def prepare_pinned_source(
    archive_path: Path,
    cache_dir: Path,
    catalog_path: Path = CATALOG_PATH,
) -> dict[str, Any]:
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    if catalog.get("archetypeId") != ARCHETYPE_ID or catalog.get("sourceCommit") != SOURCE_COMMIT:
        raise ValueError("AmazingHand catalog is not pinned to the supported source commit")
    archive_sha256 = _sha256(archive_path.read_bytes())
    if archive_sha256 != catalog.get("sourceArchiveSha256") or archive_sha256 != SOURCE_ARCHIVE_SHA256:
        raise ValueError("AmazingHand source archive SHA-256 does not match the pinned catalog")

    archive, prefix = _read_archive(archive_path)
    try:
        source_parts = {
            node["specifications"]["sourceOccurrencePath"]: node
            for node in catalog["nodes"]
            if node["level"] == "component"
        }
        archived_parts = {
            member[len(prefix):]: member
            for member in archive.namelist()
            if member.startswith(f"{prefix}{SOURCE_STEP_PREFIX}") and member.lower().endswith(".step")
        }
        if set(archived_parts) != set(source_parts):
            raise ValueError("AmazingHand source STEP part list differs from the pinned catalog")
        readme_bytes = archive.read(f"{prefix}README.md")
        if _sha256(readme_bytes) != catalog["nodes"][0]["specifications"]["sourceSha256"]:
            raise ValueError("AmazingHand README SHA-256 does not match the pinned catalog")
        cache_dir.mkdir(parents=True, exist_ok=True)
        for source_path, node in source_parts.items():
            payload = archive.read(archived_parts[source_path])
            if _sha256(payload) != node["specifications"]["sourceSha256"]:
                raise ValueError(f"AmazingHand STEP SHA-256 mismatch for {source_path}")
            shape, face_count, solid_count, brep_valid = _read_source_shape(payload, source_path)
            if node["geometry"]["kind"] == "unavailable":
                if brep_valid and face_count >= 4 and solid_count > 0:
                    raise ValueError(f"AmazingHand source geometry unexpectedly became available for {source_path}")
                continue
            if not brep_valid or face_count < 4 or solid_count < 1:
                raise ValueError(f"AmazingHand source STEP topology changed for {source_path}")
            fixture_name = node["stepFixtureName"]
            metadata = center_and_write_step(shape, cache_dir / fixture_name)
            expected_dimensions = node["dimensionsMm"]
            actual_dimensions = [metadata["dimensionsMm"][0], metadata["dimensionsMm"][2], metadata["dimensionsMm"][1]]
            if any(abs(actual - expected) > 0.01 for actual, expected in zip(actual_dimensions, expected_dimensions)):
                raise ValueError(f"AmazingHand source STEP dimensions differ from the pinned catalog for {source_path}")
            expected_center = [
                node["specifications"]["sourceCenterAppXMm"] / 1000,
                node["specifications"]["sourceCenterAppYMm"] / 1000,
                node["specifications"]["sourceCenterAppZMm"] / 1000,
            ]
            if any(abs(actual - expected) > 0.000001 for actual, expected in zip(metadata["restPositionMeters"], expected_center)):
                raise ValueError(f"AmazingHand source STEP coordinate frame differs from the pinned catalog for {source_path}")
            node["expectedStepSha256"] = metadata["stepSha256"]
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
    parser = argparse.ArgumentParser(description="Normalize the pinned AmazingHand STEP parts catalog")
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
