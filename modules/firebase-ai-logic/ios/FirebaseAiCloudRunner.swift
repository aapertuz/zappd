import Foundation

#if canImport(FirebaseAILogic) && canImport(FirebaseCore)
import FirebaseAILogic
import FirebaseCore
#endif

#if canImport(FoundationModels)
import FoundationModels
#endif

enum FirebaseAiCloudInferenceResult: Equatable, Sendable {
  case success(text: String, modelName: String)
  case unavailable(reason: String)
}

struct FirebaseAiCloudRunner: Sendable {
  private static let customAppName = "zappd-firebase-ai"

  func generate(
    prompt: String,
    systemInstruction: String?,
    config: RawFirebaseCloudConfig,
    onDelta: @Sendable (String) -> Void
  ) async -> FirebaseAiCloudInferenceResult {
    #if canImport(FirebaseAILogic) && canImport(FirebaseCore)
    let resolved = resolveFirebaseCloudOptions(config)
    guard let app = resolveFirebaseApp(resolved) else {
      return .unavailable(reason: "Firebase AI Logic cloud credentials are not configured.")
    }

    do {
      let ai = FirebaseAI.firebaseAI(app: app, backend: .googleAI())
      #if compiler(>=6.4) && canImport(FoundationModels) && canImport(GeminiLanguageModel)
      if #available(iOS 27.0, macOS 27.0, *) {
        let model = ai.geminiLanguageModel(name: resolved.cloudModelName)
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
          return .unavailable(reason: "Firebase AI Logic cloud model did not return a response.")
        }
        return .success(text: finalText, modelName: resolved.cloudModelName)
      }
      #endif

      let instructionContent = normalizeNonEmpty(systemInstruction).map {
        ModelContent(role: "system", parts: $0)
      }
      let model = ai.generativeModel(
        modelName: resolved.cloudModelName,
        systemInstruction: instructionContent
      )
      var accumulated = ""
      let stream = try model.generateContentStream(prompt)
      for try await chunk in stream {
        if let text = chunk.text, !text.isEmpty {
          accumulated += text
          onDelta(text)
        }
      }
      let finalText = accumulated.trimmingCharacters(in: .whitespacesAndNewlines)
      if finalText.isEmpty {
        return .unavailable(reason: "Firebase AI Logic cloud model did not return a response.")
      }
      return .success(text: finalText, modelName: resolved.cloudModelName)
    } catch {
      return .unavailable(reason: "Firebase AI Logic cloud inference failed.")
    }
    #else
    return .unavailable(reason: "Firebase AI Logic native SDK is unavailable in this build.")
    #endif
  }

  #if canImport(FirebaseAILogic) && canImport(FirebaseCore)
  private func resolveFirebaseApp(_ resolved: ResolvedFirebaseCloudOptions) -> FirebaseApp? {
    if let defaultApp = FirebaseApp.app() {
      return defaultApp
    }
    if let existing = FirebaseApp.app(name: Self.customAppName) {
      return existing
    }
    guard resolved.hasCloudCredentials,
          let appId = resolved.appId,
          let apiKey = resolved.apiKey,
          let projectId = resolved.projectId
    else {
      return nil
    }
    let senderId = resolved.messagingSenderId ?? "000000000000"
    let options = FirebaseOptions(googleAppID: appId, gcmSenderID: senderId)
    options.apiKey = apiKey
    options.projectID = projectId
    if let bucket = resolved.storageBucket {
      options.storageBucket = bucket
    }
    FirebaseApp.configure(name: Self.customAppName, options: options)
    return FirebaseApp.app(name: Self.customAppName)
  }
  #endif
}
