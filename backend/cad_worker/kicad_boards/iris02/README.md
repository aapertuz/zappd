# IRIS-02 electrical prototype

Goal: add a reviewable classic Nano circuit, distribution, and visible harnesses to the imported eye. This is an unverified hardware proposal. Do not power it before resolving the checks below.

`circuit.json` owns the connector nets, pin assignments and harness instructions. `iris02_electrical.py` derives the KiCad schematic, netlist, routed PCB and STEP fixtures. Run `backend/.venv/bin/python backend/cad_worker/iris02_electrical.py` from the root. It uses the existing pinned KiCad tooling plus the matching schematic package through uvx. No application dependency is added. The generator requires network access for pinned KiCad header assets when not cached. Committed STEP fixtures permit offline assembly builds.

## Wiring

Power the classic Arduino Nano through its Mini-B USB only. Connect Nano GND, D9 and D10 to J2 pins 1, 2 and 3 respectively. Leave Nano +5V, 3V3 and VIN disconnected from the servo rail. D9 drives yaw and D10 drives pitch; this is a design assignment rather than a servo requirement. Arduino's Servo library supports multiple servos without a separate PWM controller.

J1 pins 1 and 2 accept ground and nominal 4.8 V positive from a current-limited bench source. Pin 3 is deliberately unconnected. J3 and J4 pins 1, 2 and 3 are ground, servo positive and signal for yaw and pitch respectively. The PCB pin numbers are authoritative for this design; the manufacturer page identifies a JR plug but does not establish its contact order. Identify the actual servo's ground, positive and signal before making the adapter leads. CAD colors label functional nets and do not promise factory wire colors. The inlet is visible on the board; the external bench instrument and its leads are outside the assembly model.

The board shares ground between Nano and both servos. Its positive rail has no connection to J2 or Nano +5V. Copper is routed on two layers with 0.5 mm tracks; this width is a layout choice, not a current rating. The board is a Zappd distribution prototype, not a replacement Nano or a manufacturer PCB. Insulate its underside and secure it and the Nano to the rear/side of the base. Adhesive retention, actual standoff heights and connector access require physical confirmation. Harness routes are static proposals; add slack and strain relief and check the full moving envelope before motion.

## BOM

| Quantity  | Item                                                                    | Status                                                                     |
| --------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1         | Classic 5 V Arduino Nano with Mini-B USB and matching cable             | Community CAD; verify actual module                                        |
| 2         | Genuine positional TowerPro SG90 with supplied horns                    | Existing approximate envelopes                                             |
| 1         | Zappd IRIS-02 two-layer distribution PCB, 32 × 20 × 1.6 mm              | Routed prototype; not fabricated or bench tested                           |
| 4         | 1×3, 2.54 mm header and mating insulated contacts                       | KiCad reference geometry; exact manufacturer and ratings unresolved        |
| 3         | Three-conductor Nano/yaw/pitch harness                                  | Gauge, lengths, mating contacts and strain relief unresolved               |
| 1         | Current-limited nominal 4.8 V bench source and two-conductor inlet lead | External requirement; current limit and fuse to be sized from measurements |
| as needed | Insulating adhesive supports and retention                              | Physical mounting untested                                                 |

## Open engineering checks

The SG90 primary page documents 4.8 V but no complete supply range, stall current, logic thresholds or pulse endpoints. Measure/obtain those for the purchased units, establish simultaneous peak current, select the final supply, fuse, contacts and wire gauge, and verify voltage drop and temperature. Confirm Nano 5 V signal compatibility before connection. Begin unloaded with horns detached and establish safe pulse limits before mechanical motion. Static BRep/interference checks and KiCad DRC/ERC do not prove powered motion, thermal behavior or electronics ratings.

## Sources and attribution

- [Arduino classic Nano](https://docs.arduino.cc/hardware/nano/) documents 45 × 18 mm and Mini-B USB. [Official pinout](https://content.arduino.cc/assets/Pinout-NANO_latest.pdf) identifies D9, D10 and GND. [Nano guide](https://docs.arduino.cc/learn/hardware/nano-pcb-guide) identifies classic Nano 5 V logic.
- [Arduino servo troubleshooting](https://support.arduino.cc/hc/en-us/articles/360017053760-Troubleshoot-servo-motors) recommends a separate supply and common ground. [Official Servo library](https://github.com/arduino-libraries/Servo/blob/master/docs/readme.md) supports independent servo outputs.
- [TowerPro SG90](https://towerpro.com.tw/product/sg90-analog/) documents nominal 4.8 V and JR plug; no guessed current rating is used.
- Nano CAD is from the [FreeCAD community library pinned revision](https://github.com/FreeCAD/FreeCAD-library/tree/2be7a39a67d06c91b245f0489187e57bbc7f40ba/Computing/SingleBoardComputers/Arduino/Arduino%20Nano%20Rev3), not Arduino manufacturer CAD. The path commit is attributed to Charles Fox, and the STEP header references Alexandre's FreeCAD working directory. Preserve the library's attribution/license notice in `fixtures/robotic_eye_v2/LICENSE-NANO.md`. SPDX CC-BY-3.0. `nano-upstream.step` SHA-256 is `233e6040c4067e5555a36c9d4006c7b23378829868e69d5e339683c035b9bb45`. `nano.step` is centered from that source; catalog pins the derived digest.
- Header model is [KiCad PinHeader_1x03_P2.54mm_Vertical](https://gitlab.com/kicad/libraries/kicad-packages3D/-/blob/706ebf838bc436fbfd8ff19ad9da44e89574bc11/Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x03_P2.54mm_Vertical.step), SHA-256 `b91b4ac5acf1a0d28a676703db972d17b8f11ef26a85b58d60786a69246b921b`, CC-BY-SA-4.0. The existing `kicad_models.json` pins it. Distribution CAD incorporates that model under the same license. The generated harness geometry is CC0-1.0.

### CAD terminal mapping

`iris02_terminals.py` records each conductor's net, named contacts, and local CAD coordinates. Catalog harness specifications retain this mapping and explicit world CAD routes so cold worker regeneration reproduces the soldered fanout instead of parallel offsets around a bundle point. The assembly keeps one component ID per harness.

The official [Nano pinout](https://content.arduino.cc/assets/Pinout-NANO_latest.pdf) is viewed from the component side with USB up. In the pinned community STEP USB is at +X, ICSP at −X, and the component side is +Z. Consequently the digital row is Y = −7.7 mm. Its 15 pin centers run from X = +16.61 mm (D12) toward −18.95 mm (D1/TX), at 2.54 mm pitch. D10 is the third contact (11.53), D9 the fourth (8.99), and digital-row GND the twelfth (−11.33). Soldered wires meet their exposed upper metal end faces at Z = 1.75 mm. These coordinates describe this community model, not manufacturer-certified CAD or a hardware measurement.

Distribution J2/J3/J4 have X = −4/+4/+12 mm, respectively. Pin 1/2/3 centers have Y = +2.54/0/−2.54 mm and exposed metal ends at Z = 5.77 mm after KiCad centering. Each conductor ends on its corresponding metal contact. Servo-side endpoints remain approximate inspection lead exits; actual JR pin order and lead geometry require physical confirmation. No connector mating, solder process, insulation strip length, strain relief, moving clearance, or electrical compatibility is validated by these contacts.
