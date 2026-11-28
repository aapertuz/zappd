# HEX-B12 source import

The catalog is generated from the commit-pinned HEX-B12 STEP archive. Importing validates the upstream archive, the source MIT license, the STEP bytes, BRep topology, occurrence identities, and normalized fixture hashes. The visible assembly remains `unverified` because this source import does not establish engineering validation, electrical compatibility, interference clearance, or assembly instructions.

Regenerate the shared assembly specification and normalized STEP fixtures from the supplied source archive with:

```bash
backend/.venv/bin/python backend/cad_worker/hex_b12_catalog.py --archive "/Users/shearytan/Downloads/HEX-B12 Hexapod Files.zip"
```

Build render assets from the committed catalog and current pinned source with:

```bash
backend/.venv/bin/python backend/cad_worker/cli.py --archetype hex_b12_v1 --download-source --public-dir public/assemblies
```

The importer writes normalized fixtures under `backend/data/open_step_cache`, the pipeline result under `backend/data/exports/hex_b12_v1`, and content-addressed render assets under `public/assemblies`.
