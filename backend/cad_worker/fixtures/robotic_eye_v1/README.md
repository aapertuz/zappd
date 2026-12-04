# IRIS-01 static CAD prototype

These 14 STEP fixtures were imported from the local `RIS-01_CAD_Package.zip`, directory `IRIS-01/cad/step`. The ZIP SHA-256 is `8295a8a0b3a72cd3e215027e748f3694462817dffacfa660e9c521e71e289f1e`. The package's `SHA256SUMS.txt` and each catalog `expectedStepSha256` were verified before import. The tracked catalog lives at `src/shared/domain/catalog/assemblies/robotic_eye_v1.json`. Its `parametric://` references identify generated design data, not manufacturer CAD or an upstream download.

Geometry and associated design data are CC0-1.0. The package's source license is MIT. Both license notices are preserved here. Approximate SG90 envelopes are not manufacturer-certified models.

The worker automatically copies these fixtures into its working cache and validates their pinned digests. No local ZIP or prepopulated ignored cache is needed after checkout. Build and publish local render assets using the existing worker:

```bash
backend/.venv/bin/python backend/cad_worker/cli.py \
  --archetype robotic_eye_v1 --public-dir public/assemblies
```

The app's existing catalog API can also build and deliver these assets when the Python CAD environment is installed. Generated files remain in ignored `backend/data/exports/` and `public/assemblies/`.

Static BRep validity, neutral-pose interference, dimensional tolerance, connectivity, and component mapping checks do not establish hardware fit, continuous motion, torque, durability, printability, or electrical operation. The model contains no controller, electrical ports, wiring, or power system. A raw `electricalValid: true` indicates no declared electrical checks failed; it does not validate an electrical design. Servo and horn interfaces require physical fit checks.
