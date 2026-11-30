import ExpoModulesCore
import Foundation

struct FirebaseAiConfigRecord: Record {
  @Field var projectId: String?
  @Field var apiKey: String?
  @Field var appId: String?
  @Field var storageBucket: String?
  @Field var messagingSenderId: String?
  @Field var cloudModelName: String?

  func toRawConfig() -> RawFirebaseCloudConfig {
    RawFirebaseCloudConfig(
      projectId: projectId,
      apiKey: apiKey,
      appId: appId,
      storageBucket: storageBucket,
      messagingSenderId: messagingSenderId,
      cloudModelName: cloudModelName
    )
  }
}

public final class FirebaseAiLogicModule: Module {
  private let onDeviceRunner = AppleFoundationModelsRunner()
  private let cloudRunner = FirebaseAiCloudRunner()

  public func definition() -> ModuleDefinition {
    Name("ZappdFirebaseAi")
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
      Task {
        let outcome = await runner.generate(
          prompt: prompt,
          systemInstruction: systemInstruction
        ) { [weak self] delta in
          self?.sendEvent("onInferenceChunk", [
            "requestId": requestId,
            "chunk": delta,
            "inferenceSource": "on_device",
          ])
        }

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
      Task {
        let outcome = await runner.generate(
          prompt: prompt,
          systemInstruction: systemInstruction,
          config: rawConfig
        ) { [weak self] delta in
          self?.sendEvent("onInferenceChunk", [
            "requestId": requestId,
            "chunk": delta,
            "inferenceSource": "in_cloud",
          ])
        }

        switch outcome {
        case .success(let text, let modelName):
          promise.resolve([
            "available": true,
            "text": text,
            "inferenceSource": "in_cloud",
            "runtime": firebaseCloudRuntime,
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
  }
}
