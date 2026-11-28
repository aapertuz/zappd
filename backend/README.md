# CAD worker setup

From the repository root, create the Python environment and install the pinned CAD dependencies:

```bash
python3.11 -m venv backend/.venv
uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
backend/.venv/bin/python backend/cad_worker/ingest_upstream_catalog.py
```

The ingestion step downloads the CAD inputs from commit-pinned upstream URLs and prepares the verified STEP cache. Then start the app from the repository root:

```bash
bun run web
```
