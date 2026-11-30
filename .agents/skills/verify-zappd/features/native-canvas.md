# Native canvas

Native canvas opens catalog assemblies from static CAD previews. Android renders the catalog GLB with Filament. On iOS 18 and later, a development build renders the catalog USDZ with RealityKit. Older iOS versions and iOS Expo Go use the 2D assembly controls. Both platforms use the native prompt composer.

## Sub-features

- `native-launch` shows static `expo-image` previews, a 2-column layout at `width >= 720`, and the `Source Inspection` badge on `Poppy Mark I`.
- `native-open-assembly` opens `/assemblies/<archetypeId>` with the `Back to assemblies` button, assembly controls, and the prompt composer. On Poppy Mark I, the `Unverified assembly warning` lists the validation failures.
- `native-3d-assembly` renders the model and supports orbit, zoom, picking, isolation, assembly playback, and exploded view.
- `native-input-and-submit` accepts text in `Prompt input`, clears the draft on submission, displays an inline `accessibilityRole="alert"` composer notice with `Dismiss notice` on unsupported edits, and loads replacements or learning answers in the upper `AssemblyExplorerView`.

## How to get to it (user POV)

- Open the Zappd development build on an iOS Simulator or Android Emulator.
- Tap a catalog card (for example `Aero X4`) to open `/assemblies/<archetypeId>`.
- Type a prompt in `Prompt input` and tap `Send`, or interact with scene controls and `Back to assemblies`.

## Driving it with T3 Device and agent-device

Preconditions:

- Zappd Metro server is running (`./.agents/skills/verify-zappd/scripts/zappd-verify.mjs launch` and `doctor --run-id <run-id>` exit `0`, yielding `<port>`).
- For Android, run `pnpm exec expo prebuild --platform android --no-install`, then run `./gradlew :app:assembleDebug -PreactNativeDevServerPort=<port>` from `android/`. Install the debug APK on the selected emulator. For iOS, run `pnpm exec expo prebuild --platform ios`. Build the generated `zappd` workspace in the Debug configuration for the selected simulator. Set `RCT_METRO_PORT=<port>` in the build, then install the resulting app on the simulator.
- On Android Emulator, forward the ephemeral Metro port (`adb reverse tcp:<port> tcp:<port>`) before opening the dev build so the emulator can reach host `127.0.0.1:<port>`.
- T3 `device_list` reports an available iOS Simulator or Android Emulator with its `hostId` and `deviceId`.

- **Select and open device.** Call `device_list`, pick an available `hostId` and `deviceId`, and call `device_open(hostId, deviceId)`. T3 returns the bound `agent-device` CLI invocation and opens the device in the Device panel.
- **Launch Zappd against the isolated Metro port.** Use the bound `agent-device` command to open the installed Zappd development build. Capture `device_screenshot` and inspect the `"Assembly catalog"` grid, static previews, and the `Source Inspection` badge on `Poppy Mark I`.
- **Open Nova II.** Tap the Nova II card. Wait for `Loading CAD assembly` to finish. Wait for `Preparing 3D model…` to disappear and capture the assembled rover.
- **Drive the native model.** Drag to orbit and pinch to zoom. Tap the `Reset camera` icon in the lower-right corner of the viewport and check the original framing. Drag the `Explode factor` slider above the viewport to an intermediate value and then to 100%. Check that the displayed percentage and part spacing follow the slider. Drag it to 0% to collapse the assembly, then tap `Replay` in the lower toolbar. Tap the stereo camera bar and confirm the composer names the Stereolabs ZED 2i Depth Camera. The manifest ID is `comp_zed2i_stereo_camera`. Compare it with the iOS `assembly-picking` debug log after the tap. Use `Show All`, `Isolate`, and `Back` to check the focused and overview geometry. Use `agent-device record start --scope device <path>.mp4` and `record stop` to capture the actions.
- **Verify composer notice and replacement.** Submit `Make the arms longer` from Nova II. Check that the composer clears and shows `Dismiss notice`. Dismiss the notice and submit `Switch to the quadcopter`. Wait for `Loading CAD assembly` to disappear and inspect the Aero X4 geometry.
- **Verify Poppy Mark I.** Open Poppy Mark I from the catalog. Wait for `Preparing 3D model…` to disappear and confirm the geometry renders without tapping retry. Scroll through `Unverified assembly warning` and compare every message against the validation failures in the catalog response. Return to the catalog and repeat to check that the first frame renders on a fresh mount.
- **Proof and cleanup.** Archive each screenshot with `./.agents/skills/verify-zappd/scripts/zappd-verify.mjs save-evidence --run-id <run-id> --feature native-canvas --step <step> --screenshot <path> --entry-point "<user entry point>" --note "<observed state>"`, then call `device_close(hostId, deviceId)` before `./.agents/skills/verify-zappd/scripts/zappd-verify.mjs cleanup --run-id <run-id>`.

## Gotchas

- Expo generates the native project directories. Expo autolinks `modules/filament-view` on Android and `modules/realitykit-view` on iOS. Rebuild the app after changing its native module. Run `pnpm run test:ios` to check USDZ component mapping.
- Expo Router infers the origin for relative API and asset requests from Metro in development. Configure a production Expo Router `origin` or a linked production server for a release build.
- `CanvasView.tsx` sets `accessibilityLabel="Send"` on both the outer `Host` button and inner `Icon`, omits `accessibilityState={{ disabled: !canSubmit }}`, and pairs `multiline` with `returnKeyType="send"`. Tap the outer `Send` button rather than relying on the soft keyboard return key.
- Never use `xcrun simctl`, `idb`, or `adb` directly to tap, type, open apps, or take screenshots. Always use `device_open`, the bound `agent-device` CLI, and `device_screenshot`.
