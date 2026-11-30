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
}
