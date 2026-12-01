import Foundation

#if canImport(FoundationModels)
import FoundationModels
#endif

public enum AppleFoundationModelsInferenceResult: Equatable, Sendable {
  case success(text: String, modelName: String)
  case unavailable(reason: String)
}

public struct AppleFoundationModelsRunner: Sendable {
  public init() {}

  public func checkAvailability() -> AppleAvailabilityPayload {
    #if canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      switch SystemLanguageModel.default.availability {
      case .available:
        return mapAppleOnDeviceAvailability(.available)
      case .unavailable(let reason):
        switch reason {
        case .deviceNotEligible:
          return mapAppleOnDeviceAvailability(.deviceNotEligible)
        case .appleIntelligenceNotEnabled:
          return mapAppleOnDeviceAvailability(.appleIntelligenceNotEnabled)
        case .modelNotReady:
          return mapAppleOnDeviceAvailability(.modelNotReady)
        @unknown default:
          return mapAppleOnDeviceAvailability(.unavailable)
        }
      }
    }
    return mapAppleOnDeviceAvailability(.unsupportedOS)
    #else
    return mapAppleOnDeviceAvailability(.unsupportedOS)
    #endif
  }

  public func generate(
    prompt: String,
    systemInstruction: String?,
    onDelta: @Sendable (String) -> Void
  ) async -> AppleFoundationModelsInferenceResult {
    let availability = checkAvailability()
    guard availability.available else {
      return .unavailable(reason: availability.reason ?? "On-device Apple Foundation Models are unavailable.")
    }

    #if canImport(FoundationModels)
    if #available(iOS 26.0, macOS 26.0, *) {
      do {
        let model = SystemLanguageModel.default
        let session: LanguageModelSession
        if let trimmedInstruction = normalizeNonEmpty(systemInstruction) {
          session = LanguageModelSession(model: model, instructions: Instructions(trimmedInstruction))
        } else {
          session = LanguageModelSession(model: model)
        }

        var tracker = SnapshotDeltaTracker()
        let stream = session.streamResponse(to: prompt)
        for try await snapshot in stream {
          if let delta = tracker.consume(snapshot.content) {
            onDelta(delta)
          }
        }

        let finalText = tracker.fullText
        if finalText.isEmpty {
          return .unavailable(reason: "On-device Apple Foundation Models did not return a response.")
        }
        return .success(text: finalText, modelName: "apple-foundation-model")
      } catch {
        return .unavailable(reason: "On-device Apple Foundation Models could not generate a response.")
      }
    }
    #endif

    return .unavailable(reason: "On-device Apple Foundation Models require iOS 26 or later.")
  }
}
