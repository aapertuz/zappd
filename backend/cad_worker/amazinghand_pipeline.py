from __future__ import annotations

import json
import struct
from copy import deepcopy
from pathlib import Path
from typing import Any

import numpy as np

from amazinghand_electronics import ELECTRICAL_LIMITS
from catalog_ingestor import InvalidBRepError, resolve_component_step
from geometry_pipeline import run_cad_pipeline
from poppy_interference import analyze as analyze_source_interference
from validation_checks import electrical_failures
from xbf_cache import CadAssetCache


def _visual_geometry(spec: dict[str, Any], cache_dir: Path) -> dict[str, dict[str, np.ndarray]]:
    meshes: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    geometry_by_id: dict[str, dict[str, np.ndarray]] = {}
    mesh_dir = cache_dir / "amazinghand_source_meshes"
    for node in spec["nodes"]:
        if node["level"] != "component" or node["geometry"]["kind"] != "visual_only":
            continue
        specifications = node["specifications"]
        mesh_name = Path(specifications["sourceMeshPath"]).name
        mesh = meshes.get(mesh_name)
        if mesh is None:
            payload = (mesh_dir / mesh_name).read_bytes()
            count = struct.unpack_from("<I", payload, 80)[0]
            if len(payload) != 84 + count * 50:
                raise ValueError(f"Invalid pinned AmazingHand STL cache for {mesh_name}")
            record = np.dtype(
                [
                    ("normal", "<f4", (3,)),
                    ("vertices", "<f4", (3, 3)),
                    ("attribute", "<u2"),
                ]
            )
            triangles = np.frombuffer(payload, dtype=record, offset=84)
            mesh = (
                triangles["vertices"].reshape((-1, 3)).astype(np.float64),
                np.repeat(triangles["normal"], 3, axis=0).astype(np.float64),
            )
            meshes[mesh_name] = mesh
        transform = np.fromstring(specifications["mjcfWorldTransform"], sep=",").reshape((4, 4))
        transformed = (transform[:3, :3] @ mesh[0].T).T + transform[:3, 3]
        center = (transformed.min(axis=0) + transformed.max(axis=0)) / 2
        vertices = (transformed - center).astype(np.float32)
        normals = (transform[:3, :3] @ mesh[1].T).T
        normal_lengths = np.linalg.norm(normals, axis=1)
        nonzero = normal_lengths > 1e-12
        normals[nonzero] /= normal_lengths[nonzero, None]
        indices = np.arange(len(vertices), dtype=np.uint32)
        geometry_by_id[node["id"]] = {
            "vertices": vertices,
            "normals": normals.astype(np.float32),
            "indices": indices,
        }
    return geometry_by_id


def run_amazinghand_pipeline(
    spec: dict[str, Any],
    output_dir: Path,
    cache_dir: Path,
    inject_collision_test: bool = False,
    *,
    asset_cache=None,
    xbf_cache_dir: Path | None = None,
    parameter_overrides: dict[str, float | int] | None = None,
    render_views_dir: Path | None = None,
) -> dict[str, Any]:
    del parameter_overrides
    output_dir.mkdir(parents=True, exist_ok=True)
    visual_geometry = _visual_geometry(spec, cache_dir)
    inspection_spec = deepcopy(spec)
    asset_cache = asset_cache or (CadAssetCache(xbf_cache_dir) if xbf_cache_dir is not None else CadAssetCache())
    unavailable_failures: dict[str, str] = {}
    for node in inspection_spec["nodes"]:
        if (
            node["level"] not in ("component", "subcomponent")
            or node["geometry"]["kind"] != "available"
            or node.get("stepFixtureName") is None
        ):
            continue
        try:
            resolve_component_step(node, cache_dir, asset_cache)
        except InvalidBRepError as error:
            reason = str(error)
            unavailable_failures[node["id"]] = reason
            node["geometry"] = {"kind": "unavailable", "reason": reason}
            node["specifications"]["geometryStatus"] = "unavailable"
            node["stepFixtureName"] = None

    result = run_cad_pipeline(
        inspection_spec,
        output_dir,
        cache_dir,
        inject_collision_test=inject_collision_test,
        check_interference=False,
        visual_geometry_by_id=visual_geometry,
        allow_partial_geometry=True,
        asset_cache=asset_cache,
        xbf_cache_dir=xbf_cache_dir,
        render_views_dir=render_views_dir,
    )
    result_nodes = {node["id"]: node for node in result["nodes"]}
    for source_node in inspection_spec["nodes"]:
        node = result_nodes[source_node["id"]]
        node["geometry"] = source_node["geometry"]
        node["provenance"]["verificationStatus"] = "unverified"
        if source_node["geometry"]["kind"] in ("unavailable", "visual_only"):
            node["provenance"]["stepSha256"] = source_node["specifications"]["sourceSha256"]

    component_nodes = [node for node in inspection_spec["nodes"] if node["level"] == "component"]
    step_backed_ids = [
        node["id"] for node in component_nodes if node["geometry"]["kind"] == "available"
    ]
    visual_only_ids = [
        node["id"] for node in component_nodes if node["geometry"]["kind"] == "visual_only"
    ]
    unavailable_ids = [
        node["id"] for node in component_nodes if node["geometry"]["kind"] == "unavailable"
    ]
    rejected_ids = sorted(set(unavailable_ids) | set(visual_only_ids))
    validation = result["validation"]
    validation["failures"] = [
        failure
        for failure in validation["failures"]
        if failure != "Volumetric interference analysis not performed for source inspection"
    ]
    interference = analyze_source_interference(inspection_spec, cache_dir)
    validation["interferenceCheck"] = "partial"
    validation["interferenceCount"] = interference["intersectionCount"]
    validation["sourceInterferenceReport"] = interference
    validation["failures"].extend(
        f"{component_id}: {reason}" for component_id, reason in unavailable_failures.items()
    )
    if interference["intersectionCount"] or interference["unresolvedPairCount"]:
        validation["failures"].append("Source interference report contains overlaps or unresolved pairs")
    (output_dir / "interference.json").write_text(json.dumps(interference, indent=2))
    validation["availableGeometryCount"] = len(step_backed_ids)
    validation["visualOnlyComponentIds"] = visual_only_ids
    validation["unavailableComponentIds"] = unavailable_ids
    validation["rejectedCadComponentIds"] = rejected_ids
    validation["sourceInspection"] = True
    validation["inspectionLayout"] = "source_mjcf_assembled_pose"
    validation["stepBackedComponentIds"] = step_backed_ids
    validation["assemblyPoseSource"] = "pinned MJCF reference pose and composed body/geom transforms"
    if any(node.get("origin") in {"kicad_pcb_step", "procedural_harness"} for node in component_nodes):
        electrical = [*electrical_failures(spec["nodes"], spec.get("relationships", [])), *ELECTRICAL_LIMITS]
        result["validation"]["connectivityValid"] = False
        result["validation"]["electricalValid"] = False
        result["validation"]["electricalFailures"] = electrical
        result["validation"]["failures"].extend(electrical)

    result["manifest"]["componentGeometry"] = {
        node["id"]: node["geometry"]
        for node in component_nodes
        if node["geometry"]["kind"] in ("visual_only", "unavailable")
    }
    engineering = {
        "status": "unverified",
        "manufacturingReadiness": "not_established",
        "materials": "unknown",
        "manufacturingTolerances": "unknown",
        "loadsAndConstraints": "not_verified",
        "renderDimensionComparison": {
            "maximumErrorMm": validation["maxDimensionalErrorMm"],
            "thresholdMm": 0.1,
            "meaning": "CAD to render bounds comparison; not manufacturing tolerance",
        },
        "nodeMappingComplete": validation["nodeMappingComplete"],
        "rejectedCadComponentIds": rejected_ids,
        "surfaceComponentIds": [],
        "interferenceReport": "interference.json",
        "sourceComponents": interference["sourceComponents"],
        "failedChecks": list(validation["failures"]),
    }
    result["engineeringReport"] = engineering
    validation["engineeringReport"] = engineering
    result["verificationStatus"] = "unverified"
    validation["valid"] = False
    validation["failures"].append(
        "Partial source inspection: STEP-backed geometry was validated where available; visual-only source STL and unavailable source CAD remain explicitly unverified"
    )
    engineering["failedChecks"] = list(validation["failures"])
    (output_dir / "engineering.json").write_text(json.dumps(engineering, indent=2))
    (output_dir / "manifest.json").write_text(json.dumps(result["manifest"], indent=2))
    (output_dir / "pipeline_result.json").write_text(json.dumps(result, indent=2))
    return result
