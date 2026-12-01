import XCTest
@testable import FirebaseAiLogicCore

final class FirebaseAiLogicCoreTests: XCTestCase {
  func testSnapshotDeltaTrackerEmitsIncrementalDeltas() {
    var tracker = SnapshotDeltaTracker()
    XCTAssertEqual(tracker.consume("The rear motor"), "The rear motor")
    XCTAssertNil(tracker.consume("The rear motor"))
    XCTAssertEqual(tracker.consume("The rear motor spins the propeller."), " spins the propeller.")
    XCTAssertEqual(tracker.fullText, "The rear motor spins the propeller.")
  }

  func testSnapshotDeltaTrackerHandlesRevisedSnapshotPrefix() {
    var tracker = SnapshotDeltaTracker()
    XCTAssertEqual(tracker.consume("The motor turn"), "The motor turn")
    XCTAssertEqual(tracker.consume("The motor rotates the hub."), "rotates the hub.")
    XCTAssertEqual(tracker.fullText, "The motor rotates the hub.")
  }

  func testAvailabilityMapperMapsAllAppleFoundationModelStates() {
    let available = mapAppleOnDeviceAvailability(.available)
    XCTAssertTrue(available.available)
    XCTAssertEqual(available.status, "available")
    XCTAssertEqual(available.runtime, appleOnDeviceRuntime)
    XCTAssertNil(available.reason)

    let notEnabled = mapAppleOnDeviceAvailability(.appleIntelligenceNotEnabled)
    XCTAssertFalse(notEnabled.available)
    XCTAssertEqual(notEnabled.status, "unavailable")
    XCTAssertEqual(notEnabled.reason, "Apple Intelligence is not enabled on this iOS device.")

    let notReady = mapAppleOnDeviceAvailability(.modelNotReady)
    XCTAssertFalse(notReady.available)
    XCTAssertEqual(notReady.status, "downloading")

    let unsupported = mapAppleOnDeviceAvailability(.unsupportedOS)
    XCTAssertFalse(unsupported.available)
    XCTAssertEqual(unsupported.status, "unsupported")
    XCTAssertTrue(unsupported.reason?.contains("iOS 26") == true)
  }

  func testCloudOptionsResolverRejectsEmulatorPlaceholdersAndAcceptsRealCredentials() {
    let emulator = resolveFirebaseCloudOptions(
      RawFirebaseCloudConfig(
        projectId: "zappd-local-emulator",
        apiKey: "local-emulator-api-key",
        appId: "zappd-local-emulator"
      )
    )
    XCTAssertFalse(emulator.hasCloudCredentials)
    XCTAssertEqual(emulator.cloudModelName, defaultFirebaseCloudModelName)

    let cloud = resolveFirebaseCloudOptions(
      RawFirebaseCloudConfig(
        projectId: "zappd-7e788",
        apiKey: "AIzaRealKey123",
        appId: "1:123456:ios:abcdef",
        cloudModelName: "gemini-2.5-flash-lite"
      )
    )
    XCTAssertTrue(cloud.hasCloudCredentials)
    XCTAssertEqual(cloud.cloudModelName, "gemini-2.5-flash-lite")
  }

  func testAppleFoundationModelsRunnerReportsRuntimeAvailabilitySafely() {
    let runner = AppleFoundationModelsRunner()
    let payload = runner.checkAvailability()
    XCTAssertEqual(payload.runtime, appleOnDeviceRuntime)
    if payload.available {
      XCTAssertEqual(payload.status, "available")
      XCTAssertNil(payload.reason)
    } else {
      XCTAssertNotNil(payload.reason)
    }
  }

  func testTtsModelResolvesDefaultAndOverride() {
    XCTAssertEqual(resolveFirebaseCloudOptions(RawFirebaseCloudConfig()).ttsModelName, "gemini-3.8-flash-lite-tts")
    XCTAssertEqual(resolveFirebaseCloudOptions(RawFirebaseCloudConfig(ttsModelName: "  ")).ttsModelName, "gemini-3.8-flash-lite-tts")
    XCTAssertEqual(resolveFirebaseCloudOptions(RawFirebaseCloudConfig(ttsModelName: " test-tts ")).ttsModelName, "test-tts")
  }

  func testCloudBackendAndLocationResolveDefaultsAndOverrides() {
    let defaults = resolveFirebaseCloudOptions(RawFirebaseCloudConfig())
    XCTAssertEqual(defaults.cloudBackend, defaultFirebaseCloudBackend)
    XCTAssertEqual(defaults.cloudLocation, defaultFirebaseCloudLocation)

    let googleAi = resolveFirebaseCloudOptions(
      RawFirebaseCloudConfig(cloudBackend: " GOOGLE_AI ", cloudLocation: " us-central1 ")
    )
    XCTAssertEqual(googleAi.cloudBackend, "google_ai")
    XCTAssertEqual(googleAi.cloudLocation, "us-central1")

    let fallback = resolveFirebaseCloudOptions(
      RawFirebaseCloudConfig(cloudBackend: "unsupported", cloudLocation: "  ")
    )
    XCTAssertEqual(fallback.cloudBackend, "agent_platform")
    XCTAssertEqual(fallback.cloudLocation, "global")
  }

  func testCloudFailureReasonSanitizesKeysAndAppendsDetail() {
    let redacted = formatFirebaseCloudFailureReason(
      fallback: "Firebase AI Logic multimodal generation failed.",
      detail: "Request failed for https://example.test/v1?key=AIzaSecret123&alt=sse\nstatus 429"
    )
    XCTAssertTrue(redacted.hasPrefix("Firebase AI Logic multimodal generation failed: "))
    XCTAssertFalse(redacted.contains("AIzaSecret123"))
    XCTAssertTrue(redacted.contains("status 429"))
    XCTAssertEqual(
      formatFirebaseCloudFailureReason(fallback: "Fallback failed.", detail: "   "),
      "Fallback failed."
    )
  }

  func testWavContainsRiffHeaderAndPreservesPcmSamples() {
    let wav = wrapPcm16ToWav(pcmData: Data([1, 2, 3, 4]), sampleRate: 24000, channels: 1)
    XCTAssertEqual(
      Array(wav),
      Array("RIFF".utf8) + [40, 0, 0, 0] + Array("WAVEfmt ".utf8) +
        [16, 0, 0, 0, 1, 0, 1, 0, 192, 93, 0, 0, 128, 187, 0, 0, 2, 0, 16, 0] +
        Array("data".utf8) + [4, 0, 0, 0, 1, 2, 3, 4]
    )
  }
}
