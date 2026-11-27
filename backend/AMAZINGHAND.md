# Inspect the AmazingHand source assembly

Zappd loads Pollen Robotics' pinned right-hand MJCF pose with separate IDs for each part occurrence. The render assets contain 162 occurrences under 33 source bodies. The precise STEP subset contains 42 occurrences. The other 120 use 12 pinned source STL meshes for visual inspection.

## Set up the CAD worker

Run these commands from the repository root:

```bash
python3.11 -m venv backend/.venv
uv pip install --python backend/.venv/bin/python \
  cadquery-ocp==7.8.1.1.post1 numpy==2.4.6 pygltflib==1.16.5 pytest==9.0.2
```

## Generate the catalog

Install the CAD worker dependencies from the repository's requirements file:

```bash
uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
```

Fetch the pinned ZIP and generate the GLB, USDZ, STEP, manifest, and pipeline result files:

```bash
backend/.venv/bin/python backend/cad_worker/cli.py \
  --archetype amazinghand_v1 \
  --download-source \
  --public-dir public/assemblies
```

The command stores the ZIP in `backend/data/open_step_cache/amazinghand_pinned_source.zip`. It validates the archive and source-file SHA-256 values and checks the STEP topology before exporting. The exporter replaces the files in both `backend/data/exports/amazinghand_v1/` and `public/assemblies/amazinghand_v1/`.

To regenerate the checked-in catalog from the cached ZIP, run:

```bash
backend/.venv/bin/python backend/cad_worker/amazinghand_catalog.py \
  --archive backend/data/open_step_cache/amazinghand_pinned_source.zip
```

Rerun the export command after changing the catalog.

## Source and limits

The source is Pollen Robotics' AmazingHand commit `3e8241074df3436a3044ced4881e3bb2133aa725`. Its archive SHA-256 is `0a4ddf6ad476f4f9329d728c59a7f0a5065e914c8da7b61ebb3c109a36430573`. The mechanical design uses `CC-BY-4.0`. The repository's software license is Apache-2.0. Zappd attributes the mechanical design to Pollen Robotics.

The catalog keeps each MJCF body path and visual geom index as an occurrence identity. It composes the body and geom transforms from the right-hand zero keyframe. Repeated source meshes therefore remain distinct and selectable. The catalog has no inferred relationships or assembly instructions.

The exporter places mapped STEP solids in the source pose and uses STL geometry only for visual-only occurrences. `model.step` contains the 42 STEP-backed occurrences. `model.glb` and `model.usdz` contain all 162 occurrences, each mapped to its catalog ID. These exports do not establish fit, mechanical validity, or manufacturing readiness. The inspection result stays unverified, and the pipeline does not run interference analysis.
