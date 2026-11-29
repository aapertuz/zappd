# Dual Scorpion source inspection

The catalog imports the 70 follower STEP parts from [momoiorg-repository/dual_scorpion](https://github.com/momoiorg-repository/dual_scorpion) at commit [`cc5b46ca9611ea5568b017bc5bff9f01945d25a3`](https://github.com/momoiorg-repository/dual_scorpion/commit/cc5b46ca9611ea5568b017bc5bff9f01945d25a3). The archive includes the Apache-2.0 license. Source files keep their upstream URLs and SHA-256 values in `src/shared/domain/data/dual_scorpion_v1.json`.

## Import the source archive

Install the backend dependencies once:

```bash
python3.11 -m venv backend/.venv
uv pip install --python backend/.venv/bin/python \
  cadquery-ocp==8.0.1.1.0 numpy==2.4.6 pygltflib==1.16.5 pytest==9.0.2
```

Import the supplied source archive and produce the app assets:

```bash
backend/.venv/bin/python backend/cad_worker/cli.py \
  --archetype dual_scorpion_v1 \
  --source-archive "/path/to/Dual Scorpion CAD STL files.zip" \
  --public-dir public/assemblies
```

The importer checks the pinned STEP names and hashes, Apache-2.0 license, URDF collision-part mapping, and URDF joint translations. It writes centered STEP fixtures to `backend/data/open_step_cache/` and the GLB, USDZ, STEP, manifest, and inspection reports to `backend/data/exports/dual_scorpion_v1/`. The `--public-dir` flag also copies the export to `public/assemblies/<manifestHash>/`. Git ignores these generated directories.

To fetch the same commit-pinned archive instead of using a local ZIP, replace `--source-archive ...` with `--download-source`.

## Source coordinate mapping and limits

The source STEP files are in global, Z-up millimeters. Their part positions align with the source URDF collision meshes after applying the zero-pose joint translations; the largest observed bounding-box difference is under 1 mm. The importer converts each part center to the app's Y-up meter frame as `[x, z, -y]`. The original 70 STEP files remain the geometry source; the URDF mesh is used to establish stable link parents and check the source frame.

The catalog is source inspection only. It retains separate component IDs for all 70 STEP parts. The 57 parts with valid BReps are rendered from STEP; 13 motor-case STEP files fail BRep topology validation and remain explicitly unavailable. The importer does not substitute URDF meshes or leader/follower print STLs for those rejected parts, and it does not add assembly instructions or mechanical validation claims.

The design derives from SO-101. Keep the upstream Apache-2.0 license and attribution with any redistributed source or derived assets.

## Proposed follower electronics

The pinned driver and build guide document a separate bus for each arm, with eight addressed 7.4 V STS3215 servos per bus. The rendered model adds two proposed Zappd KiCad controller layouts and three-conductor cable runs. The proposed chain follows servo IDs as a routing choice. The source leaves the physical cable order, mounting, power supply, and load budget unspecified.

The build guide points to a Waveshare adapter. Waveshare publishes a STEP download without a stated CAD license and describes direct servo power pass-through with a 5 A board limit. Zappd's reference layout uses KiCad package models. Its DRC checks the component placement. The controller circuit, power ratings, and physical fit remain unverified. [Waveshare adapter specifications](https://docs.waveshare.com/Bus_Servo_Adapter_A) and [Waveshare adapter FAQ](https://docs.waveshare.com/Bus_Servo_Adapter_A/FAQ).

On a cold cache, the worker needs `uvx` and network access to rebuild the controller STEP from pinned KiCad inputs. The worker checks the rebuilt digest before using it. Board and harness geometry appears in STEP, GLB, and USDZ under the same component IDs.
