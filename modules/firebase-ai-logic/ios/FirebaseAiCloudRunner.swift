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

enum FirebaseAiSpeechResult: Sendable {
  case success(audioBase64: String, mimeType: String, modelName: String)
  case unavailable(reason: String)
}

struct FirebaseAiCloudRunner: Sendable {
  private static let customAppName = "zappd-firebase-ai"
  private static let appLock = NSLock()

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
      let backend = resolveCloudBackend(resolved)
      let ai = FirebaseAI.firebaseAI(app: app, backend: backend)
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
      return .unavailable(
        reason: formatFirebaseCloudFailureReason(
          fallback: "Firebase AI Logic cloud inference failed.",
          detail: error.localizedDescription
        )
      )
    }
    #else
    return .unavailable(reason: "Firebase AI Logic native SDK is unavailable in this build.")
    #endif
  }

  func generateMultimodal(
    prompt: String,
    systemInstruction: String?,
    audioBase64: String?,
    audioMimeType: String?,
    responseMimeType: String?,
    config: RawFirebaseCloudConfig,
    onDelta: @Sendable (String) -> Void
  ) async -> FirebaseAiCloudInferenceResult {
    #if canImport(FirebaseAILogic) && canImport(FirebaseCore)
    let resolved = resolveFirebaseCloudOptions(config)
    guard let app = resolveFirebaseApp(resolved) else {
      return .unavailable(reason: "Firebase AI Logic cloud credentials are not configured.")
    }
    let responseSchema: Schema?
    do {
      responseSchema = try config.responseJsonSchema.map(decodeFirebaseAiResponseSchema)
    } catch {
      return .unavailable(reason: "Firebase AI Logic cannot use this response schema on iOS.")
    }

    var parts: [any Part] = []
    if let audioBase64, let audioMimeType {
      guard let audio = Data(base64Encoded: audioBase64), !audio.isEmpty else {
        return .unavailable(reason: "Firebase AI Logic audio input is invalid.")
      }
      parts.append(InlineDataPart(data: audio, mimeType: audioMimeType))
    }
    parts.append(TextPart(prompt))
    let content = ModelContent(parts: parts)
    let instruction = normalizeNonEmpty(systemInstruction).map { ModelContent(role: "system", parts: $0) }
    let backend = resolveCloudBackend(resolved)
    let model = FirebaseAI.firebaseAI(app: app, backend: backend).generativeModel(
      modelName: resolved.cloudModelName,
      generationConfig: GenerationConfig(responseMIMEType: responseMimeType, responseSchema: responseSchema),
      systemInstruction: instruction
    )

    do {
      var text = ""
      for try await chunk in try model.generateContentStream([content]) {
        if let delta = chunk.text, !delta.isEmpty {
          text += delta
          onDelta(delta)
        }
      }
      let finalText = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !finalText.isEmpty else {
        return .unavailable(reason: "Firebase AI Logic did not return a response.")
      }
      return .success(text: finalText, modelName: resolved.cloudModelName)
    } catch {
      return .unavailable(
        reason: formatFirebaseCloudFailureReason(
          fallback: "Firebase AI Logic multimodal generation failed.",
          detail: error.localizedDescription
        )
      )
    }
    #else
    return .unavailable(reason: "Firebase AI Logic native SDK is unavailable in this build.")
    #endif
  }

  func synthesizeSpeech(text: String, voiceName: String?, config: RawFirebaseCloudConfig) async -> FirebaseAiSpeechResult {
    #if canImport(FirebaseAILogic) && canImport(FirebaseCore)
    let resolved = resolveFirebaseCloudOptions(config)
    guard let app = resolveFirebaseApp(resolved) else {
      return .unavailable(reason: "Firebase AI Logic cloud credentials are not configured.")
    }
    let backend = resolveCloudBackend(resolved)
    let model = FirebaseAI.firebaseAI(app: app, backend: backend).generativeModel(
      modelName: resolved.ttsModelName,
      generationConfig: GenerationConfig(
        responseModalities: [.audio],
        speechConfig: SpeechConfig(voiceName: voiceName ?? "Kore")
      )
    )
    do {
      let response = try await model.generateContent(text)
      let audio = response.candidates.lazy.flatMap { $0.content.parts }
        .compactMap { $0 as? InlineDataPart }
        .first { !$0.data.isEmpty && $0.mimeType.lowercased().hasPrefix("audio/") }
      guard let audio else {
        return .unavailable(reason: "Firebase AI Logic did not return speech audio.")
      }
      let format = audio.mimeType.split(separator: ";").first?.trimmingCharacters(in: .whitespaces).lowercased()
      if format == "audio/pcm" || format == "audio/l16" {
        guard audio.data.count.isMultiple(of: 2) else {
          return .unavailable(reason: "Firebase AI Logic returned invalid 16-bit PCM audio.")
        }
        let wav = wrapPcm16ToWav(pcmData: audio.data, sampleRate: 24000, channels: 1)
        return .success(audioBase64: wav.base64EncodedString(), mimeType: "audio/wav", modelName: resolved.ttsModelName)
      }
      return .success(
        audioBase64: audio.data.base64EncodedString(),
        mimeType: audio.mimeType,
        modelName: resolved.ttsModelName
      )
    } catch {
      return .unavailable(
        reason: formatFirebaseCloudFailureReason(
          fallback: "Firebase AI Logic speech synthesis failed.",
          detail: error.localizedDescription
        )
      )
    }
    #else
    return .unavailable(reason: "Firebase AI Logic native SDK is unavailable in this build.")
    #endif
  }

  #if canImport(FirebaseAILogic) && canImport(FirebaseCore)
  private func resolveCloudBackend(_ resolved: ResolvedFirebaseCloudOptions) -> Backend {
    resolved.cloudBackend == "google_ai"
      ? .googleAI()
      : .agentPlatform(location: resolved.cloudLocation)
  }
  private func resolveFirebaseApp(_ resolved: ResolvedFirebaseCloudOptions) -> FirebaseApp? {
    Self.appLock.withLock {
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
  }
  #endif
}
