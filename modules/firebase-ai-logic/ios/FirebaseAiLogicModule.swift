import ExpoModulesCore
import Foundation

struct FirebaseAiConfigRecord: Record {
  @Field var projectId: String?
  @Field var apiKey: String?
  @Field var appId: String?
  @Field var storageBucket: String?
  @Field var messagingSenderId: String?
  @Field var cloudModelName: String?
  @Field var ttsModelName: String?
  @Field var cloudBackend: String?
  @Field var cloudLocation: String?
  @Field var responseJsonSchema: String?

  func toRawConfig() -> RawFirebaseCloudConfig {
    RawFirebaseCloudConfig(
      projectId: projectId,
      apiKey: apiKey,
      appId: appId,
      storageBucket: storageBucket,
      messagingSenderId: messagingSenderId,
      cloudModelName: cloudModelName,
      ttsModelName: ttsModelName,
      cloudBackend: cloudBackend,
      cloudLocation: cloudLocation,
      responseJsonSchema: responseJsonSchema
    )
  }
}

public final class FirebaseAiLogicModule: Module {
  private static let moduleName = "ZappdFirebaseAi"
  private let onDeviceRunner = AppleFoundationModelsRunner()
  private let cloudRunner = FirebaseAiCloudRunner()

  public func definition() -> ModuleDefinition {
    Name(Self.moduleName)
    Events("onInferenceChunk")

    AsyncFunction("checkOnDeviceAvailability") { (_: FirebaseAiConfigRecord, promise: Promise) in
      promise.resolve(self.onDeviceRunner.checkAvailability().toDictionary())
    }

    AsyncFunction("generateOnDeviceContent") {
      (
        requestId: String,
        prompt: String,
        systemInstruction: String?,
        _: FirebaseAiConfigRecord,
        promise: Promise
      ) in
      let runner = self.onDeviceRunner
      let onDelta = self.inferenceChunkHandler(requestId: requestId, inferenceSource: "on_device")
      Task {
        let outcome = await runner.generate(
          prompt: prompt,
          systemInstruction: systemInstruction,
          onDelta: onDelta
        )

        switch outcome {
        case .success(let text, let modelName):
          promise.resolve([
            "available": true,
            "text": text,
            "inferenceSource": "on_device",
            "runtime": appleOnDeviceRuntime,
            "modelName": modelName,
          ])
        case .unavailable(let reason):
          promise.resolve([
            "available": false,
            "reason": reason,
          ])
        }
      }
    }

    AsyncFunction("generateCloudContent") {
      (
        requestId: String,
        prompt: String,
        systemInstruction: String?,
        config: FirebaseAiConfigRecord,
        promise: Promise
      ) in
      let runner = self.cloudRunner
      let rawConfig = config.toRawConfig()
      let onDelta = self.inferenceChunkHandler(requestId: requestId, inferenceSource: "in_cloud")
      Task {
        let outcome = await runner.generate(
          prompt: prompt,
          systemInstruction: systemInstruction,
          config: rawConfig,
          onDelta: onDelta
        )

        promise.resolve(outcome.toDictionary())
      }
    }

    AsyncFunction("generateMultimodalContent") {
      (
        requestId: String,
        prompt: String,
        systemInstruction: String?,
        audioBase64: String?,
        audioMimeType: String?,
        responseMimeType: String?,
        config: FirebaseAiConfigRecord,
        promise: Promise
      ) in
      let runner = self.cloudRunner
      let rawConfig = config.toRawConfig()
      let onDelta = self.inferenceChunkHandler(requestId: requestId, inferenceSource: "in_cloud")
      Task {
        let outcome = await runner.generateMultimodal(
          prompt: prompt,
          systemInstruction: systemInstruction,
          audioBase64: audioBase64,
          audioMimeType: audioMimeType,
          responseMimeType: responseMimeType,
          config: rawConfig,
          onDelta: onDelta
        )
        promise.resolve(outcome.toDictionary())
      }
    }

    AsyncFunction("synthesizeSpeechAudio") {
      (_: String, text: String, voiceName: String?, config: FirebaseAiConfigRecord, promise: Promise) in
      let runner = self.cloudRunner
      let rawConfig = config.toRawConfig()
      Task {
        let outcome = await runner.synthesizeSpeech(text: text, voiceName: voiceName, config: rawConfig)
        switch outcome {
        case .success(let audioBase64, let mimeType, let modelName):
          promise.resolve([
            "available": true,
            "audioBase64": audioBase64,
            "mimeType": mimeType,
            "modelName": modelName,
          ])
        case .unavailable(let reason):
          promise.resolve(["available": false, "reason": reason])
        }
      }
    }
  }

  private func inferenceChunkHandler(
    requestId: String,
    inferenceSource: String
  ) -> @Sendable (String) -> Void {
    { [weak appContext] chunk in
      let module = appContext?.moduleRegistry.get(moduleWithName: Self.moduleName) as? FirebaseAiLogicModule
      module?.sendEvent("onInferenceChunk", [
        "requestId": requestId,
        "chunk": chunk,
        "inferenceSource": inferenceSource,
      ])
    }
  }
}

private extension FirebaseAiCloudInferenceResult {
  func toDictionary() -> [String: Any] {
    switch self {
    case .success(let text, let modelName):
      return [
        "available": true,
        "text": text,
        "inferenceSource": "in_cloud",
        "runtime": firebaseCloudRuntime,
        "modelName": modelName,
      ]
    case .unavailable(let reason):
      return ["available": false, "reason": reason]
    }
  }
}
