package expo.modules.firebaseailogic

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class FirebaseAiConfigRecord : Record {
  @Field var projectId: String? = null
  @Field var apiKey: String? = null
  @Field var appId: String? = null
  @Field var storageBucket: String? = null
  @Field var messagingSenderId: String? = null
  @Field var cloudModelName: String? = null

  fun toRawConfig(): RawFirebaseAiConfig = RawFirebaseAiConfig(
    projectId = projectId,
    apiKey = apiKey,
    appId = appId,
    storageBucket = storageBucket,
    messagingSenderId = messagingSenderId,
    cloudModelName = cloudModelName,
  )
}

class FirebaseAiLogicModule : Module() {
  private val moduleScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  private val engine: FirebaseAiLogicEngine? by lazy {
    appContext.reactContext?.applicationContext?.let { context ->
      FirebaseAiLogicEngine(context, moduleScope)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ZappdFirebaseAi")
    Events("onInferenceChunk")

    AsyncFunction("checkOnDeviceAvailability") { config: FirebaseAiConfigRecord, promise: Promise ->
      val currentEngine = engine
      if (currentEngine == null) {
        promise.resolve(mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNAVAILABLE).toMap())
        return@AsyncFunction
      }
      moduleScope.launch {
        promise.resolve(currentEngine.checkOnDeviceAvailability(config.toRawConfig()).toMap())
      }
    }

    AsyncFunction("generateOnDeviceContent") {
      requestId: String,
      prompt: String,
      systemInstruction: String?,
      config: FirebaseAiConfigRecord,
      promise: Promise ->
      val currentEngine = engine
      if (currentEngine == null) {
        promise.resolve(
          mapOf(
            "available" to false,
            "reason" to "Android application context is unavailable.",
          ),
        )
        return@AsyncFunction
      }
      moduleScope.launch {
        val result = currentEngine.generateOnDeviceContent(
          requestId = requestId,
          prompt = prompt,
          systemInstruction = systemInstruction,
          config = config.toRawConfig(),
        ) { id, chunk, source ->
          sendEvent(
            "onInferenceChunk",
            mapOf("requestId" to id, "chunk" to chunk, "inferenceSource" to source),
          )
        }
        promise.resolve(result)
      }
    }

    AsyncFunction("generateCloudContent") {
      requestId: String,
      prompt: String,
      systemInstruction: String?,
      config: FirebaseAiConfigRecord,
      promise: Promise ->
      val currentEngine = engine
      if (currentEngine == null) {
        promise.resolve(
          mapOf(
            "available" to false,
            "reason" to "Android application context is unavailable.",
          ),
        )
        return@AsyncFunction
      }
      moduleScope.launch {
        val result = currentEngine.generateCloudContent(
          requestId = requestId,
          prompt = prompt,
          systemInstruction = systemInstruction,
          config = config.toRawConfig(),
        ) { id, chunk, source ->
          sendEvent(
            "onInferenceChunk",
            mapOf("requestId" to id, "chunk" to chunk, "inferenceSource" to source),
          )
        }
        promise.resolve(result)
      }
    }

    OnDestroy {
      moduleScope.cancel()
    }
  }
}
