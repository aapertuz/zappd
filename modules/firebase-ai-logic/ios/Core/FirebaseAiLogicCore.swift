import Foundation

public let appleOnDeviceRuntime = "apple_foundation_models"
public let firebaseCloudRuntime = "firebase_ai_logic_cloud"
public let defaultFirebaseCloudModelName = "gemini-2.5-flash"
public let defaultFirebaseTtsModelName = "gemini-2.5-flash-preview-tts"

public enum AppleOnDeviceAvailabilityStatus: Equatable, Sendable {
  case available
  case deviceNotEligible
  case appleIntelligenceNotEnabled
  case modelNotReady
  case unsupportedOS
  case unavailable
}

public struct AppleAvailabilityPayload: Equatable, Sendable {
  public let available: Bool
  public let status: String
  public let runtime: String
  public let reason: String?

  public init(available: Bool, status: String, runtime: String, reason: String?) {
    self.available = available
    self.status = status
    self.runtime = runtime
    self.reason = reason
  }

  public func toDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "available": available,
      "status": status,
      "runtime": runtime,
    ]
    if let reason {
      dict["reason"] = reason
    } else {
      dict["reason"] = NSNull()
    }
    return dict
  }
}

public func mapAppleOnDeviceAvailability(_ status: AppleOnDeviceAvailabilityStatus) -> AppleAvailabilityPayload {
  switch status {
  case .available:
    return AppleAvailabilityPayload(
      available: true,
      status: "available",
      runtime: appleOnDeviceRuntime,
      reason: nil
    )
  case .deviceNotEligible:
    return AppleAvailabilityPayload(
      available: false,
      status: "unavailable",
      runtime: appleOnDeviceRuntime,
      reason: "On-device Apple Foundation Models are not supported on this iOS device."
    )
  case .appleIntelligenceNotEnabled:
    return AppleAvailabilityPayload(
      available: false,
      status: "unavailable",
      runtime: appleOnDeviceRuntime,
      reason: "Apple Intelligence is not enabled on this iOS device."
    )
  case .modelNotReady:
    return AppleAvailabilityPayload(
      available: false,
      status: "downloading",
      runtime: appleOnDeviceRuntime,
      reason: "On-device Apple Foundation Models are not ready yet."
    )
  case .unsupportedOS:
    return AppleAvailabilityPayload(
      available: false,
      status: "unsupported",
      runtime: appleOnDeviceRuntime,
      reason: "On-device Apple Foundation Models require iOS 26 or later."
    )
  case .unavailable:
    return AppleAvailabilityPayload(
      available: false,
      status: "unavailable",
      runtime: appleOnDeviceRuntime,
      reason: "On-device Apple Foundation Models are unavailable."
    )
  }
}

public struct SnapshotDeltaTracker: Sendable {
  private var latestSnapshot: String = ""

  public init() {}

  public mutating func consume(_ snapshot: String) -> String? {
    guard !snapshot.isEmpty else { return nil }
    if snapshot == latestSnapshot { return nil }
    let delta: String
    if snapshot.hasPrefix(latestSnapshot) {
      delta = String(snapshot.dropFirst(latestSnapshot.count))
    } else {
      let sharedPrefixCount = zip(latestSnapshot, snapshot).prefix { $0 == $1 }.count
      delta = String(snapshot.dropFirst(sharedPrefixCount))
    }
    latestSnapshot = snapshot
    return delta.isEmpty ? nil : delta
  }

  public var fullText: String {
    latestSnapshot.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

public struct RawFirebaseCloudConfig: Sendable {
  public let projectId: String?
  public let apiKey: String?
  public let appId: String?
  public let storageBucket: String?
  public let messagingSenderId: String?
  public let cloudModelName: String?
  public let ttsModelName: String?
  public let responseJsonSchema: String?

  public init(
    projectId: String? = nil,
    apiKey: String? = nil,
    appId: String? = nil,
    storageBucket: String? = nil,
    messagingSenderId: String? = nil,
    cloudModelName: String? = nil,
    ttsModelName: String? = nil,
    responseJsonSchema: String? = nil
  ) {
    self.projectId = projectId
    self.apiKey = apiKey
    self.appId = appId
    self.storageBucket = storageBucket
    self.messagingSenderId = messagingSenderId
    self.cloudModelName = cloudModelName
    self.ttsModelName = ttsModelName
    self.responseJsonSchema = responseJsonSchema
  }
}

public struct ResolvedFirebaseCloudOptions: Equatable, Sendable {
  public let projectId: String?
  public let apiKey: String?
  public let appId: String?
  public let storageBucket: String?
  public let messagingSenderId: String?
  public let cloudModelName: String
  public let ttsModelName: String
  public let hasCloudCredentials: Bool
}

public func normalizeNonEmpty(_ value: String?) -> String? {
  guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
    return nil
  }
  return trimmed
}

public func resolveFirebaseCloudOptions(_ config: RawFirebaseCloudConfig) -> ResolvedFirebaseCloudOptions {
  let projectId = normalizeNonEmpty(config.projectId)
  let apiKey = normalizeNonEmpty(config.apiKey)
  let appId = normalizeNonEmpty(config.appId)
  let cloudModelName = normalizeNonEmpty(config.cloudModelName) ?? defaultFirebaseCloudModelName
  let isEmulatorKey = apiKey == "local-emulator-api-key"
  let isEmulatorApp = appId == "zappd-local-emulator"
  let hasCloudCredentials =
    projectId != nil &&
    apiKey != nil &&
    appId != nil &&
    !isEmulatorKey &&
    !isEmulatorApp

  return ResolvedFirebaseCloudOptions(
    projectId: projectId,
    apiKey: apiKey,
    appId: appId,
    storageBucket: normalizeNonEmpty(config.storageBucket),
    messagingSenderId: normalizeNonEmpty(config.messagingSenderId),
    cloudModelName: cloudModelName,
    ttsModelName: normalizeNonEmpty(config.ttsModelName) ?? defaultFirebaseTtsModelName,
    hasCloudCredentials: hasCloudCredentials
  )
}

public func wrapPcm16ToWav(pcmData: Data, sampleRate: UInt32, channels: UInt16) -> Data {
  var wav = Data(capacity: 44 + pcmData.count)
  func appendLittleEndian<T: FixedWidthInteger>(_ value: T) {
    var encoded = value.littleEndian
    Swift.withUnsafeBytes(of: &encoded) { wav.append(contentsOf: $0) }
  }

  let blockAlignment = channels * 2
  wav.append(contentsOf: "RIFF".utf8)
  appendLittleEndian(UInt32(36 + pcmData.count))
  wav.append(contentsOf: "WAVEfmt ".utf8)
  appendLittleEndian(UInt32(16))
  appendLittleEndian(UInt16(1))
  appendLittleEndian(channels)
  appendLittleEndian(sampleRate)
  appendLittleEndian(sampleRate * UInt32(blockAlignment))
  appendLittleEndian(blockAlignment)
  appendLittleEndian(UInt16(16))
  wav.append(contentsOf: "data".utf8)
  appendLittleEndian(UInt32(pcmData.count))
  wav.append(pcmData)
  return wav
}
