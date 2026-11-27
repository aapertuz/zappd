# Import AmazingHand source parts

Use the pinned AmazingHand source catalog to inspect its STEP parts in Zappd.

## Set up the CAD worker

Run these commands from the repository root:

```bash
python3.11 -m venv backend/.venv
uv pip install --python backend/.venv/bin/python \
  cadquery-ocp==7.8.1.1.post1 numpy==2.4.6 pygltflib==1.16.5 pytest==9.0.2
```

## Generate the catalog

The catalog records the pinned source archive SHA-256 and a SHA-256 for each STEP file. Run the importer with the source ZIP to regenerate the checked-in catalog:

```bash
backend/.venv/bin/python backend/cad_worker/amazinghand_catalog.py --archive /path/to/AmazingHand.zip
```

Generate the GLB, USDZ, and STEP exports with:

```bash
backend/.venv/bin/python backend/cad_worker/cli.py --archetype amazinghand_v1 --source-archive /path/to/AmazingHand.zip --public-dir public/assemblies
```

The command validates the archive hash, per-file SHA-256 values, and STEP topology before creating local fixtures and exports. Use `--download-source` instead of `--source-archive /path/to/AmazingHand.zip` to fetch the pinned archive.

## Source and limits

The importer reads 20 STEP files from Pollen Robotics' AmazingHand commit `3e8241074df3436a3044ced4881e3bb2133aa725`. The mechanical design uses `CC-BY-4.0`. The repository's software license is Apache-2.0. Zappd attributes the mechanical design to Pollen Robotics.

The source provides separate part files, not STEP assembly occurrences. Its MuJoCo model places repeated and articulated STL visuals, including parts without matching STEP occurrences. Zappd therefore shows STEP parts in a spaced inspection layout. The layout positions do not describe an assembled hand. The catalog contains no inferred relationships or assembly steps, and the importer marks the result as unverified source inspection.
