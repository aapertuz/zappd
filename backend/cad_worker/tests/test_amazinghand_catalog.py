from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from amazinghand_catalog import CATALOG_PATH, SOURCE_ARCHIVE_SHA256, SOURCE_COMMIT, prepare_pinned_source


def test_amazinghand_catalog_is_a_pinned_parts_collection() -> None:
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))
    nodes = catalog["nodes"]
    components = [node for node in nodes if node["level"] == "component"]
    ids = {node["id"] for node in nodes}

    assert catalog["archetypeId"] == "amazinghand_v1"
    assert catalog["sourceCommit"] == SOURCE_COMMIT
    assert catalog["sourceArchiveSha256"] == SOURCE_ARCHIVE_SHA256
    assert catalog["sourceLicense"] == "CC-BY-4.0"
    assert catalog["softwareLicense"] == "Apache-2.0"
    assert catalog["sourceAssembly"]["kind"] == "parts_collection"
    assert catalog["sourceAssembly"]["placementStatus"].startswith("Not imported.")
    assert catalog["inspectionLayout"]["kind"] == "spaced_parts_collection_not_assembly"
    assert catalog["relationships"] == []
    assert catalog["assemblySteps"] == []
    assert len(components) == 20
    assert len(ids) == len(nodes)
    assert sum(node["parentId"] is None for node in nodes) == 1
    assert all(node["parentId"] is None or node["parentId"] in ids for node in nodes)
    assert all(node["geometry"]["kind"] == "available" for node in components)
    assert all(node["specifications"]["brepSolids"] > 0 for node in components)
    assert all(node["explodeDistanceMeters"] > 0 for node in components)
    assert len({tuple(node["restPositionMeters"]) for node in components}) == len(components)
    assert all(
        re.fullmatch(r"[a-f0-9]{64}", node["specifications"]["sourceSha256"])
        for node in components
    )
    assert all(
        node["sourceUrl"].startswith(
            f"https://raw.githubusercontent.com/pollen-robotics/AmazingHand/{SOURCE_COMMIT}/cad/step/"
        )
        for node in components
    )
    assert all(
        node["specifications"]["inspectionLayout"] == "spaced_parts_collection_not_assembly"
        for node in components
    )


def test_amazinghand_ingestor_rejects_a_different_archive_hash(tmp_path: Path) -> None:
    source = tmp_path / "different-source.zip"
    source.write_bytes(b"not the pinned source archive")

    with pytest.raises(ValueError, match="archive SHA-256"):
        prepare_pinned_source(source, tmp_path / "cache")
