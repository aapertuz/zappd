from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from geometry_pipeline import run_cad_pipeline
from hex_b12_electronics import ELECTRICAL_LIMITS
from validation_checks import electrical_failures


SOURCE_INSPECTION_FAILURES = (
    "Source STEP inspection does not establish engineering validation",
    "Mechanical interference validation was not performed",
    "Electrical compatibility validation was not performed",
    "Assembly instructions are not established by source import",
)


def run_hex_b12_pipeline(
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
    result = run_cad_pipeline(
        spec,
        output_dir,
        cache_dir,
        inject_collision_test=inject_collision_test,
        check_interference=False,
        allow_partial_geometry=True,
        asset_cache=asset_cache,
        xbf_cache_dir=xbf_cache_dir,
        render_views_dir=render_views_dir,
    )
    result_nodes = {node["id"]: node for node in result["nodes"]}
    for source_node in spec["nodes"]:
        node = result_nodes[source_node["id"]]
        node["geometry"] = source_node["geometry"]
        node["provenance"]["verificationStatus"] = "unverified"

    validation = result["validation"]
    validation["interferenceCheck"] = "not_performed"
    validation["sourceInspection"] = True
    validation["valid"] = False
    if any(
        node["level"] == "component" and node.get("origin") in {"kicad_pcb_step", "procedural_harness"}
        for node in spec["nodes"]
    ):
        electrical = [*electrical_failures(spec["nodes"], spec.get("relationships", [])), *ELECTRICAL_LIMITS]
        validation["connectivityValid"] = False
        validation["electricalValid"] = False
        validation["electricalFailures"] = electrical
        validation["failures"] = list(dict.fromkeys([*validation["failures"], *electrical]))
    validation["failures"] = list(dict.fromkeys([*validation["failures"], *SOURCE_INSPECTION_FAILURES]))
    solid_count = sum(
        node["level"] == "component"
        and node["geometry"]["kind"] == "available"
        and node["geometry"].get("role") == "solid"
        for node in spec["nodes"]
    )
    validation["sourceInterferenceReport"] = {
        "status": "partial",
        "solidCount": solid_count,
        "possiblePairCount": solid_count * (solid_count - 1) // 2,
        "candidatePairCount": 0,
        "intersectionCount": 0,
        "unresolvedPairCount": 0,
        "volumeThresholdMm3": 0.001,
        "aabbToleranceMm": 1e-7,
        "excludedComponents": [],
        "pairs": [],
        "limitations": ["Volumetric interference analysis was not performed for source inspection"],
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
        "rejectedCadComponentIds": [
            node["id"]
            for node in spec["nodes"]
            if node["level"] == "component" and node["geometry"]["kind"] == "unavailable"
        ],
        "surfaceComponentIds": [
            node["id"]
            for node in spec["nodes"]
            if node["level"] == "component"
            and node["geometry"]["kind"] == "available"
            and node["geometry"].get("role") == "surface"
        ],
        "failedChecks": validation["failures"],
    }
    result["engineeringReport"] = engineering
    validation["engineeringReport"] = engineering
    validation["verificationStatus"] = "unverified"
    result["verificationStatus"] = "unverified"
    (output_dir / "engineering.json").write_text(json.dumps(engineering, indent=2), encoding="utf-8")
    (output_dir / "pipeline_result.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result
