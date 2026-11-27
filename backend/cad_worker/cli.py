from __future__ import annotations

import argparse
import json
import shutil
import sys
from tempfile import TemporaryDirectory
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from catalog_specs import CATALOG_SPECS, resolve_catalog_spec
from geometry_pipeline import run_cad_pipeline


def main() -> int:
    parser = argparse.ArgumentParser(description="Zappd OpenCascade Phase 1 CAD pipeline CLI")
    parser.add_argument("--archetype", required=False, default="quadcopter_drone_v1")
    parser.add_argument("--all-archetypes", action="store_true")
    parser.add_argument("--output-dir", required=False)
    parser.add_argument("--public-dir", required=False)
    parser.add_argument("--cache-dir", required=False)
    parser.add_argument("--catalog-json", required=False)
    parser.add_argument("--source-archive", required=False)
    parser.add_argument("--download-source", action="store_true")
    parser.add_argument("--json-out", required=False)
    parser.add_argument("--inject-collision-test", action="store_true")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    cache_dir = Path(args.cache_dir) if args.cache_dir else repo_root / "backend" / "data" / "open_step_cache"

    targets = [*CATALOG_SPECS, "poppy_humanoid_v1"] if args.all_archetypes else [args.archetype]
    if args.all_archetypes and args.download_source:
        targets.extend(["dual_scorpion_v1", "amazinghand_v1"])
    elif args.all_archetypes and args.source_archive:
        targets.append("dual_scorpion_v1")
    results = []
    for archetype_id in targets:
        out_dir = (
            Path(args.output_dir)
            if args.output_dir and not args.all_archetypes
            else repo_root / "backend" / "data" / "exports" / archetype_id
        )
        if archetype_id == "poppy_humanoid_v1":
            from poppy_catalog import POPPY_SPEC_PATH, POPPY_SOURCE_URL, import_poppy
            from ingest_upstream_catalog import fetch_bytes
            if not POPPY_SPEC_PATH.exists():
                source = cache_dir / "Poppy_Humanoid.STEP"
                cache_dir.mkdir(parents=True, exist_ok=True)
                if not source.exists():
                    source.write_bytes(fetch_bytes(POPPY_SOURCE_URL))
                spec = import_poppy(source, cache_dir)
                POPPY_SPEC_PATH.write_text(json.dumps(spec, indent=2))
            else:
                spec = json.loads(POPPY_SPEC_PATH.read_text())
        elif archetype_id == "dual_scorpion_v1":
            from dual_scorpion_catalog import CATALOG_PATH, download_pinned_archive, prepare_pinned_source

            catalog_path = Path(args.catalog_json) if args.catalog_json else CATALOG_PATH

            if args.source_archive and args.download_source:
                raise ValueError("Choose either --source-archive or --download-source")
            if args.source_archive:
                source_archive = Path(args.source_archive)
                spec = prepare_pinned_source(source_archive, cache_dir, catalog_path)
            elif args.download_source:
                with TemporaryDirectory(prefix="zappd-dual-scorpion-") as temporary:
                    source_archive = download_pinned_archive(Path(temporary) / "dual_scorpion.zip")
                    spec = prepare_pinned_source(source_archive, cache_dir, catalog_path)
            else:
                raise ValueError(
                    "Dual Scorpion source inspection needs --source-archive or --download-source"
                )
        elif archetype_id == "amazinghand_v1":
            from amazinghand_catalog import CATALOG_PATH, download_pinned_archive, prepare_pinned_source

            catalog_path = Path(args.catalog_json) if args.catalog_json else CATALOG_PATH

            if args.source_archive and args.download_source:
                raise ValueError("Choose either --source-archive or --download-source")
            if args.source_archive:
                source_archive = Path(args.source_archive)
                spec = prepare_pinned_source(source_archive, cache_dir, catalog_path)
            elif args.download_source:
                source_archive = download_pinned_archive(cache_dir / "amazinghand_pinned_source.zip")
                spec = prepare_pinned_source(source_archive, cache_dir, catalog_path)
            else:
                raise ValueError(
                    "AmazingHand source inspection needs --source-archive or --download-source"
                )
        else:
            spec = resolve_catalog_spec(archetype_id, args.catalog_json)
        pipeline = run_cad_pipeline
        if archetype_id == "poppy_humanoid_v1":
            from poppy_pipeline import run_poppy_pipeline
            pipeline = run_poppy_pipeline
        elif archetype_id == "dual_scorpion_v1":
            from dual_scorpion_pipeline import run_dual_scorpion_pipeline
            pipeline = run_dual_scorpion_pipeline
        elif archetype_id == "amazinghand_v1":
            from amazinghand_pipeline import run_amazinghand_pipeline
            pipeline = run_amazinghand_pipeline
        result = pipeline(
            spec,
            output_dir=out_dir,
            cache_dir=cache_dir,
            inject_collision_test=args.inject_collision_test,
        )
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "pipeline_result.json").write_text(
            json.dumps(result, indent=2), encoding="utf-8"
        )
        if args.public_dir or args.all_archetypes:
            pub_base = Path(args.public_dir) if args.public_dir else repo_root / "public" / "assemblies"
            pub_dir = pub_base / archetype_id
            pub_dir.mkdir(parents=True, exist_ok=True)
            for filename in ("model.glb", "model.step", "model.usdz", "manifest.json", "pipeline_result.json", "interference.json", "engineering.json"):
                if filename in ("interference.json", "engineering.json") and archetype_id != "poppy_humanoid_v1":
                    continue
                shutil.copy2(out_dir / filename, pub_dir / filename)
        results.append(result)

    payload = results if args.all_archetypes else results[0]
    rendered = json.dumps(payload, indent=2)
    if args.json_out:
        out_json_path = Path(args.json_out)
        out_json_path.parent.mkdir(parents=True, exist_ok=True)
        out_json_path.write_text(rendered, encoding="utf-8")
    else:
        print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
