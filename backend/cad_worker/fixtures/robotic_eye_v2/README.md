# IRIS-02 static CAD prototype fixtures

These 17 STEP files preserve the exact bytes supplied in `IRIS-02_Orbital_Eye.zip`.
The source archive SHA-256 is `3c5f858003775b360f7247880de4f412b570e68aeb7800eb7a1a788c9ef8268a`.
The shared catalog at `src/shared/domain/catalog/assemblies/robotic_eye_v2.json` pins every STEP digest and original `parametric://zappd/robotic_eye_v2/` provenance.

Geometry is CC0-1.0. The package's source code is MIT licensed. Both supplied license notices are preserved here.

The generic CAD worker copies these fixtures into a working cache when runtime caches are absent, checks their digests, and derives STEP, GLB and USDZ exports. Run `backend/.venv/bin/python backend/cad_worker/cli.py --archetype robotic_eye_v2 --output-dir backend/data/exports/robotic_eye_v2` to rebuild.

Validation describes static geometry only. SG90 servo envelopes are approximate and horn interfaces require match drilling and physical measurement. Hardware fit, powered motion and electrical operation remain unverified. The added Nano, distribution PCB and harness prototype is documented in `../../kicad_boards/iris02/README.md`. Fixed eyelids move with the yaw frame; they do not articulate independently. The electrical model reports unresolved supply, servo and wiring specifications through `electricalFailures`; the assembly must remain unverified until these are resolved. `nano-upstream.step` preserves the pinned CC-BY-3.0 FreeCAD community model, `nano.step` is its centered derivative, `distribution.step` derives from the committed KiCad design and incorporates CC-BY-SA-4.0 KiCad header geometry, and the three CC0-1.0 harness fixtures derive from declared port relationships.
