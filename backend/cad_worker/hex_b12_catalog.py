from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import re
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDF import TDF_Label
from OCP.collections import Sequence_TDF_Label
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf

from hex_b12_electronics import apply_hex_b12_electronics, prepare_hex_b12_board_fixtures
from ingest_upstream_catalog import center_and_write_step, exact_bounds_mm


REPO_ROOT = Path(__file__).resolve().parents[2]
ARCHETYPE_ID = "hex_b12_v1"
SOURCE_COMMIT = "dd9b695151ef803fe9e507ac1c9fcc64af05abe7"
SOURCE_REPOSITORY = "https://github.com/Josh4minee/HEX-B12.V1"
SOURCE_ROOT = f"HEX-B12.V1-{SOURCE_COMMIT}"
SOURCE_ARCHIVE_MEMBER = "CAD/Hexapod/hexapod.zip"
SOURCE_ARCHIVE_URL = f"https://raw.githubusercontent.com/Josh4minee/HEX-B12.V1/{SOURCE_COMMIT}/{SOURCE_ARCHIVE_MEMBER}"
SOURCE_LICENSE_URL = f"https://raw.githubusercontent.com/Josh4minee/HEX-B12.V1/{SOURCE_COMMIT}/LICENSE"
SOURCE_ARCHIVE_SHA256 = "aedb9b8f8ecbb77c765bd48e20a411c979bebc1c4cf4fb217115ed8d0d242dab"
SOURCE_LICENSE_SHA256 = "58b7c60a498340756463674f587989104356f4fe9d5ce40c9a86f8f67b6c79c6"
SOURCE_STEP_MEMBER = "hexapod.stp"
SOURCE_STEP_SHA256 = "89a949bb862e80fd943892fc191234503ae13019c2b7f8c8bc0c7b943dff11a4"
SOURCE_LICENSE = "MIT"
SOURCE_NAME = f"Josh4minee, HEX-B12 V1 at {SOURCE_COMMIT}"
SOURCE_ROOT_ID = "hex_b12_assembly"
CATALOG_PATH = REPO_ROOT / "src" / "shared" / "domain" / "catalog" / "assemblies" / f"{ARCHETYPE_ID}.json"
COMPONENT_PATTERN = re.compile(r"[^a-z0-9]+")
SOURCE_COORDINATE_FRAME = "step_y_up_global_millimeters"
NORMALIZED_COORDINATE_FRAME = "step_z_up_global_millimeters"
SOURCE_TO_NORMALIZED_TRANSFORM = "rotation_x_positive_90_degrees"


def _sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def _validate_zip_paths(archive: zipfile.ZipFile) -> set[str]:
    roots: set[str] = set()
    for info in archive.infolist():
        path = PurePosixPath(info.filename)
        if path.is_absolute() or ".." in path.parts:
            raise ValueError(f"Unsafe source archive path: {info.filename}")
        if path.parts:
            roots.add(path.parts[0])
    return roots


def _source_payloads(archive_path: Path) -> tuple[bytes, bytes, bytes]:
    with zipfile.ZipFile(archive_path) as outer:
        if _validate_zip_paths(outer) != {SOURCE_ROOT}:
            raise ValueError(f"Expected source archive root {SOURCE_ROOT}")
        license_bytes = outer.read(f"{SOURCE_ROOT}/LICENSE")
        if _sha256(license_bytes) != SOURCE_LICENSE_SHA256:
            raise ValueError("HEX-B12 source license SHA-256 does not match the pinned upstream bytes")
        nested_archive = outer.read(f"{SOURCE_ROOT}/{SOURCE_ARCHIVE_MEMBER}")
    if _sha256(nested_archive) != SOURCE_ARCHIVE_SHA256:
        raise ValueError("HEX-B12 source STEP archive SHA-256 does not match the pinned upstream bytes")
    with zipfile.ZipFile(io.BytesIO(nested_archive)) as source:
        if _validate_zip_paths(source) != {SOURCE_STEP_MEMBER}:
            raise ValueError(f"Expected the pinned source archive to contain {SOURCE_STEP_MEMBER}")
        step_bytes = source.read(SOURCE_STEP_MEMBER)
    if _sha256(step_bytes) != SOURCE_STEP_SHA256:
        raise ValueError("HEX-B12 STEP SHA-256 does not match the pinned upstream bytes")
    return nested_archive, license_bytes, step_bytes


def _label_name(label: TDF_Label) -> str:
    name = TDataStd_Name()
    if not label.FindAttribute(TDataStd_Name.GetID_s(), name):
        raise ValueError("HEX-B12 STEP occurrence is missing its source product name")
    value = name.Get().ToExtString().strip()
    if not value:
        raise ValueError("HEX-B12 STEP occurrence has an empty source product name")
    return value


def _read_document(step_bytes: bytes):
    with tempfile.NamedTemporaryFile(suffix=".stp") as source:
        source.write(step_bytes)
        source.flush()
        reader = STEPCAFControl_Reader()
        document = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
        if reader.ReadFile(source.name) != IFSelect_RetDone or not reader.Transfer(document):
            raise RuntimeError("Could not read the pinned HEX-B12 STEP assembly")
    return document


def _component_id(source_path: str, name: str) -> str:
    slug = COMPONENT_PATTERN.sub("_", name.casefold()).strip("_")[:28] or "part"
    suffix = hashlib.sha256(source_path.encode("utf-8")).hexdigest()[:12]
    return f"hex_b12_{slug}_{suffix}"


def _component_geometry(shape: Any) -> tuple[int, bool, str]:
    face_count = 0
    faces = TopExp_Explorer(shape, TopAbs_FACE)
    while faces.More():
        face_count += 1
        faces.Next()
    solids = TopExp_Explorer(shape, TopAbs_SOLID)
    role = "solid" if solids.More() else "surface"
    return face_count, BRepCheck_Analyzer(shape).IsValid(), role


def _source_to_normalized_frame(shape: Any) -> Any:
    transform = gp_Trsf()
    transform.SetRotation(
        gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)),
        math.pi / 2,
    )
    return BRepBuilderAPI_Transform(shape, transform, True).Shape()


ELECTRONICS_SUBASSEMBLY_NAME = "electronics mounting:1"
ELECTRONICS_BOARD_KEYWORDS = ("arduino", "pca:", "nrf", "baterijas")
POWER_PART_KEYWORDS = ("ubec", "relay", "fuse")


def _electronics_child_category(name: str) -> str:
    lowered = name.casefold()
    if any(keyword in lowered for keyword in ELECTRONICS_BOARD_KEYWORDS):
        return "electronics"
    if any(keyword in lowered for keyword in POWER_PART_KEYWORDS):
        return "power"
    return "cad_part"


def _build_component_node(
    source_path: str,
    source_name: str,
    parent_id: str,
    depth: int,
    category: str,
    shape: Any,
    cache_dir: Path,
) -> dict[str, Any]:
    node_id = _component_id(source_path, source_name)
    normalized = _source_to_normalized_frame(shape)
    face_count, brep_valid, role = _component_geometry(normalized)
    fixture_name = f"{ARCHETYPE_ID}_{hashlib.sha256(source_path.encode('utf-8')).hexdigest()[:20]}.step"
    if brep_valid and face_count >= 4:
        metadata = center_and_write_step(normalized, cache_dir / fixture_name)
        geometry = {"kind": "available", "role": role}
        fixture_name = metadata["stepFixtureName"]
        expected_step_sha256 = metadata["stepSha256"]
        dimensions = [metadata["dimensionsMm"][0], metadata["dimensionsMm"][2], metadata["dimensionsMm"][1]]
        rest_position = metadata["restPositionMeters"]
        geometry_status = "available"
    else:
        minimum, maximum = exact_bounds_mm(normalized)
        dimensions = [
            round(maximum[0] - minimum[0], 2),
            round(maximum[2] - minimum[2], 2),
            round(maximum[1] - minimum[1], 2),
        ]
        center = [(minimum[axis] + maximum[axis]) / 2 for axis in range(3)]
        rest_position = [round(center[0] / 1000, 6), round(center[2] / 1000, 6), round(-center[1] / 1000, 6)]
        geometry = {"kind": "unavailable", "reason": "Source STEP topology failed validation or has insufficient geometric detail"}
        fixture_name = None
        expected_step_sha256 = None
        geometry_status = "unavailable"
    specifications: dict[str, Any] = {
        "sourceSha256": SOURCE_STEP_SHA256,
        "sourceOccurrencePath": source_path,
        "sourceArchiveSha256": SOURCE_ARCHIVE_SHA256,
        "sourceLicenseSha256": SOURCE_LICENSE_SHA256,
        "sourceCoordinateFrame": SOURCE_COORDINATE_FRAME,
        "normalizedCoordinateFrame": NORMALIZED_COORDINATE_FRAME,
        "sourceToNormalizedTransform": SOURCE_TO_NORMALIZED_TRANSFORM,
        "applicationCoordinateFrame": "y_up_meters",
        "engineeringValidation": "Not established by source import",
        "brepFaces": face_count,
        "geometryStatus": geometry_status,
        "geometryDetail": role if geometry_status == "available" else "unavailable",
    }
    node: dict[str, Any] = {
        "id": node_id,
        "parentId": parent_id,
        "name": source_name,
        "level": "component",
        "depth": depth,
        "category": category,
        "colorHex": "#aeb9c6",
        "dimensionsMm": dimensions,
        "restPositionMeters": rest_position,
        "explodeDirection": [0.0, 0.0, 0.0],
        "explodeDistanceMeters": 0.0,
        "materialHint": "unspecified",
        "origin": "open_step_catalog",
        "spdxLicense": SOURCE_LICENSE,
        "sourceUrl": SOURCE_ARCHIVE_URL,
        "sourceName": SOURCE_NAME,
        "stepFixtureName": fixture_name,
        "geometry": geometry,
        "specifications": specifications,
    }
    if expected_step_sha256 is not None:
        node["expectedStepSha256"] = expected_step_sha256
        specifications["normalizedStepSha256"] = expected_step_sha256
    return node


def _build_catalog(step_bytes: bytes, cache_dir: Path) -> dict[str, Any]:
    document = _read_document(step_bytes)
    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    roots = Sequence_TDF_Label()
    shape_tool.GetFreeShapes(roots)
    if roots.Length() != 1 or _label_name(roots.Value(1)).casefold() != "hexapod":
        raise ValueError("Expected one source STEP product named hexapod")

    root_label = roots.Value(1)
    root_children = Sequence_TDF_Label()
    if not shape_tool.GetComponents_s(root_label, root_children) or root_children.Length() == 0:
        raise ValueError("HEX-B12 STEP product has no source occurrences")

    nodes: list[dict[str, Any]] = []
    child_bounds: list[tuple[tuple[float, float, float], tuple[float, float, float]]] = []
    for index, label in enumerate(root_children, start=1):
        source_name = _label_name(label)
        source_path = f"hexapod/{index:02d}/{source_name}"
        shape = shape_tool.GetShape_s(label)
        if shape.IsNull():
            raise ValueError(f"HEX-B12 source occurrence has no geometry: {source_path}")
        source_bounds_min, source_bounds_max = exact_bounds_mm(shape)
        child_bounds.append((source_bounds_min, source_bounds_max))
        if source_name == ELECTRONICS_SUBASSEMBLY_NAME:
            parent_loc = shape_tool.GetLocation_s(label)
            referred = TDF_Label()
            shape_tool.GetReferredShape_s(label, referred)
            sub_children = Sequence_TDF_Label()
            if not shape_tool.GetComponents_s(referred, sub_children) or sub_children.Length() == 0:
                raise ValueError("HEX-B12 electronics mounting subassembly has no children")
            subsystem_id = _component_id(source_path, source_name)
            sub_dims = [
                round(source_bounds_max[0] - source_bounds_min[0], 2),
                round(source_bounds_max[1] - source_bounds_min[1], 2),
                round(source_bounds_max[2] - source_bounds_min[2], 2),
            ]
            nodes.append({
                "id": subsystem_id,
                "parentId": SOURCE_ROOT_ID,
                "name": source_name,
                "level": "subsystem",
                "depth": 1,
                "category": "assembly",
                "colorHex": "#aeb9c6",
                "dimensionsMm": sub_dims,
                "restPositionMeters": [0.0, 0.0, 0.0],
                "explodeDirection": [0.0, 0.0, 0.0],
                "explodeDistanceMeters": 0.0,
                "materialHint": "unspecified",
                "origin": "open_step_catalog",
                "spdxLicense": SOURCE_LICENSE,
                "sourceUrl": SOURCE_ARCHIVE_URL,
                "sourceName": SOURCE_NAME,
                "stepFixtureName": None,
                "geometry": {"kind": "assembly"},
                "specifications": {
                    "sourceSha256": SOURCE_STEP_SHA256,
                    "sourceOccurrencePath": source_path,
                    "sourceArchiveSha256": SOURCE_ARCHIVE_SHA256,
                    "sourceLicenseSha256": SOURCE_LICENSE_SHA256,
                    "sourceCoordinateFrame": SOURCE_COORDINATE_FRAME,
                    "normalizedCoordinateFrame": NORMALIZED_COORDINATE_FRAME,
                    "sourceToNormalizedTransform": SOURCE_TO_NORMALIZED_TRANSFORM,
                    "applicationCoordinateFrame": "y_up_meters",
                    "engineeringValidation": "Not established by source import",
                    "geometryStatus": "assembly",
                    "geometryDetail": "hierarchy",
                },
            })
            for sub_index in range(1, sub_children.Length() + 1):
                sub_label = sub_children.Value(sub_index)
                sub_name = _label_name(sub_label)
                sub_path = f"{source_path}/{sub_index:02d}/{sub_name}"
                sub_shape = shape_tool.GetShape_s(sub_label).Moved(parent_loc)
                if sub_shape.IsNull():
                    raise ValueError(f"HEX-B12 subassembly occurrence has no geometry: {sub_path}")
                nodes.append(_build_component_node(
                    sub_path,
                    sub_name,
                    subsystem_id,
                    2,
                    _electronics_child_category(sub_name),
                    sub_shape,
                    cache_dir,
                ))
            continue
        nodes.append(_build_component_node(
            source_path,
            source_name,
            SOURCE_ROOT_ID,
            1,
            "cad_part",
            shape,
            cache_dir,
        ))

    root_min = [min(bounds[0][axis] for bounds in child_bounds) for axis in range(3)]
    root_max = [max(bounds[1][axis] for bounds in child_bounds) for axis in range(3)]
    source_center = [(root_min[axis] + root_max[axis]) / 2 for axis in range(3)]
    root_center = [source_center[axis] / 1000 for axis in range(3)]
    root_dimensions = [
        round(root_max[0] - root_min[0], 2),
        round(root_max[1] - root_min[1], 2),
        round(root_max[2] - root_min[2], 2),
    ]
    root_node = {
        "id": SOURCE_ROOT_ID,
        "parentId": None,
        "name": "HEX-B12 Hexapod",
        "level": "project",
        "depth": 0,
        "category": "assembly",
        "colorHex": "#aeb9c6",
        "dimensionsMm": root_dimensions,
        "restPositionMeters": [0.0, 0.0, 0.0],
        "explodeDirection": [0.0, 0.0, 0.0],
        "explodeDistanceMeters": 0.0,
        "materialHint": "unspecified",
        "origin": "open_step_catalog",
        "spdxLicense": SOURCE_LICENSE,
        "sourceUrl": SOURCE_ARCHIVE_URL,
        "sourceName": SOURCE_NAME,
        "stepFixtureName": None,
        "geometry": {"kind": "assembly"},
        "specifications": {
            "sourceSha256": SOURCE_STEP_SHA256,
            "sourceOccurrencePath": "hexapod",
            "sourceArchiveSha256": SOURCE_ARCHIVE_SHA256,
            "sourceLicenseSha256": SOURCE_LICENSE_SHA256,
            "sourceCoordinateFrame": SOURCE_COORDINATE_FRAME,
            "normalizedCoordinateFrame": NORMALIZED_COORDINATE_FRAME,
            "sourceToNormalizedTransform": SOURCE_TO_NORMALIZED_TRANSFORM,
            "applicationCoordinateFrame": "y_up_meters",
            "engineeringValidation": "Not established by source import",
            "geometryStatus": "assembly",
            "geometryDetail": "hierarchy",
        },
    }
    for node in nodes:
        if node["level"] != "component":
            continue
        delta = [node["restPositionMeters"][axis] - root_center[axis] for axis in range(3)]
        length = sum(value * value for value in delta) ** 0.5
        if length > 1e-9:
            node["explodeDirection"] = [round(value / length, 9) for value in delta]
        node["explodeDistanceMeters"] = max(0.025, min(0.12, max(node["dimensionsMm"]) / 2000))
    catalog = {
        "semantics": "source_inspection",
        "archetypeId": ARCHETYPE_ID,
        "title": "HEX-B12 source CAD inspection",
        "commercialName": "HEX-B12 Hexapod",
        "summary": "Pinned HEX-B12 STEP occurrence hierarchy with unpacked internal electronics and proposed wiring harnesses. CAD topology and render export are inspected; engineering validation, powered kinematics, electrical compatibility, and assembly instructions are not established.",
        "keywords": ["hex b12", "hex-b12", "hexapod", "six-legged robot", "robotheca hex b12"],
        "rootNodeId": SOURCE_ROOT_ID,
        "spdxLicense": SOURCE_LICENSE,
        "nodes": [root_node, *nodes],
        "relationships": [],
        "assemblySteps": [],
    }
    return apply_hex_b12_electronics(catalog, cache_dir)


def _read_catalog(catalog_path: Path) -> dict[str, Any]:
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    if catalog.get("archetypeId") != ARCHETYPE_ID or catalog.get("rootNodeId") != SOURCE_ROOT_ID:
        raise ValueError("HEX-B12 catalog does not match the pinned source import")
    return catalog


def prepare_pinned_source(archive_path: Path, cache_dir: Path, catalog_path: Path = CATALOG_PATH) -> dict[str, Any]:
    nested_archive, _license_bytes, step_bytes = _source_payloads(archive_path)
    if _sha256(nested_archive) != SOURCE_ARCHIVE_SHA256:
        raise ValueError("HEX-B12 source archive SHA-256 does not match the pinned catalog")
    catalog = _read_catalog(catalog_path)
    prepare_hex_b12_board_fixtures(catalog, cache_dir)
    with tempfile.TemporaryDirectory(prefix="hex-b12-pinned-import-") as temporary_directory:
        imported_catalog_path = Path(temporary_directory) / "catalog.json"
        subprocess.run(
            [
                sys.executable,
                str(Path(__file__).resolve()),
                "--archive", str(archive_path.resolve()),
                "--cache-dir", str(cache_dir.resolve()),
                "--catalog-out", str(imported_catalog_path),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        imported = _read_catalog(imported_catalog_path)
    expected = {
        node["specifications"]["sourceOccurrencePath"]: node
        for node in catalog["nodes"]
        if node["level"] == "component" and node["origin"] == "open_step_catalog"
    }
    actual = {
        node["specifications"]["sourceOccurrencePath"]: node
        for node in imported["nodes"]
        if node["level"] == "component" and node["origin"] == "open_step_catalog"
    }
    if expected.keys() != actual.keys():
        raise ValueError("HEX-B12 source STEP occurrence list differs from the pinned catalog")
    for source_path, node in expected.items():
        actual_node = actual[source_path]
        for field in ("id", "parentId", "name", "dimensionsMm", "restPositionMeters", "stepFixtureName", "expectedStepSha256"):
            if node.get(field) != actual_node.get(field):
                raise ValueError(f"HEX-B12 pinned {field} mismatch for {source_path}")
        if node["geometry"] != actual_node["geometry"]:
            raise ValueError(f"HEX-B12 geometry classification mismatch for {source_path}")
        if node["specifications"].get("sourceSha256") != SOURCE_STEP_SHA256:
            raise ValueError(f"HEX-B12 source STEP digest mismatch for {source_path}")
        if node["geometry"]["kind"] == "available":
            fixture = cache_dir / node["stepFixtureName"]
            if not fixture.is_file() or _sha256(fixture.read_bytes()) != actual_node.get("expectedStepSha256"):
                raise ValueError(f"HEX-B12 normalized STEP fixture mismatch for {source_path}")
    return catalog


def download_pinned_archive(destination: Path) -> Path:
    if destination.is_file():
        try:
            _source_payloads(destination)
            return destination
        except (ValueError, zipfile.BadZipFile, KeyError):
            pass
    headers = {"User-Agent": "zappd-cad-ingestor/1.0", "Accept": "application/zip"}
    payloads = []
    for url, expected_sha256 in (
        (SOURCE_ARCHIVE_URL, SOURCE_ARCHIVE_SHA256),
        (SOURCE_LICENSE_URL, SOURCE_LICENSE_SHA256),
    ):
        request = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(request, timeout=120) as response:
            payload = response.read()
        if _sha256(payload) != expected_sha256:
            raise ValueError(f"HEX-B12 upstream SHA-256 mismatch for {url}")
        payloads.append(payload)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(f"{SOURCE_ROOT}/LICENSE", payloads[1])
        archive.writestr(f"{SOURCE_ROOT}/{SOURCE_ARCHIVE_MEMBER}", payloads[0])
    return destination


def main() -> int:
    parser = argparse.ArgumentParser(description="Import the pinned HEX-B12 STEP assembly")
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--catalog-out", type=Path, default=CATALOG_PATH)
    parser.add_argument("--cache-dir", type=Path, default=REPO_ROOT / "backend" / "data" / "open_step_cache")
    args = parser.parse_args()
    _nested_archive, _license_bytes, step_bytes = _source_payloads(args.archive)
    catalog = _build_catalog(step_bytes, args.cache_dir)
    args.catalog_out.parent.mkdir(parents=True, exist_ok=True)
    args.catalog_out.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"archetypeId": ARCHETYPE_ID, "nodes": len(catalog["nodes"]), "components": len(catalog["nodes"]) - 1, "catalog": str(args.catalog_out)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
