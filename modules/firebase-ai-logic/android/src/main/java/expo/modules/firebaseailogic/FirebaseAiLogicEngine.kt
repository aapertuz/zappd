package expo.modules.firebaseailogic

import android.content.Context
import android.os.Build
import android.util.Base64
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.OnDeviceModelStatus
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.InlineDataPart
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.ResponseModality
import com.google.firebase.ai.type.SpeechConfig
import com.google.firebase.ai.type.Voice
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch

internal class FirebaseAiLogicEngine(
  private val context: Context,
  private val backgroundScope: CoroutineScope,
) {
  private val downloadStarted = AtomicBoolean(false)

  @OptIn(PublicPreviewAPI::class)
  suspend fun checkOnDeviceAvailability(config: RawFirebaseAiConfig): AvailabilityPayload {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNSUPPORTED)
    }

    return try {
      val resolved = resolveFirebaseAppOptions(config)
      val model = createOnDeviceModel(resolved, systemInstruction = null)
      val extension = model.onDeviceExtension
        ?: return mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNAVAILABLE)
      val status = extension.checkStatus()
      when (status) {
        OnDeviceModelStatus.AVAILABLE ->
          mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.AVAILABLE)
        OnDeviceModelStatus.DOWNLOADABLE -> {
          triggerBackgroundDownload(model)
          mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.DOWNLOADABLE)
        }
        OnDeviceModelStatus.DOWNLOADING ->
          mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.DOWNLOADING)
        else -> mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNAVAILABLE)
      }
    } catch (_: Throwable) {
      mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNAVAILABLE)
    }
  }

  @OptIn(PublicPreviewAPI::class)
  suspend fun generateOnDeviceContent(
    requestId: String,
    prompt: String,
    systemInstruction: String?,
    config: RawFirebaseAiConfig,
    emitChunk: (String, String, String) -> Unit,
  ): Map<String, Any?> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      val payload = mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNSUPPORTED)
      return mapOf("available" to false, "reason" to (payload.reason ?: "Unsupported Android version."))
    }

    return try {
      val resolved = resolveFirebaseAppOptions(config)
      val model = createOnDeviceModel(resolved, systemInstruction)
      val extension = model.onDeviceExtension
        ?: return mapOf(
          "available" to false,
          "reason" to "On-device Gemini Nano extension is unavailable.",
        )

      when (extension.checkStatus()) {
        OnDeviceModelStatus.AVAILABLE -> Unit
        OnDeviceModelStatus.DOWNLOADABLE -> {
          triggerBackgroundDownload(model)
          return mapOf(
            "available" to false,
            "reason" to "On-device Gemini Nano model is downloading and not ready yet.",
          )
        }
        OnDeviceModelStatus.DOWNLOADING ->
          return mapOf(
            "available" to false,
            "reason" to "On-device Gemini Nano model is still downloading.",
          )
        else ->
          return mapOf(
            "available" to false,
            "reason" to "On-device Gemini Nano model is unavailable on this Android device.",
          )
      }

      val accumulator = FilteredStreamAccumulator(requiredSource = "on_device")
      model.generateContentStream(prompt).collect { response ->
        val source = if (response.inferenceSource == InferenceSource.ON_DEVICE) "on_device" else "in_cloud"
        val emitted = accumulator.append(response.text, source)
        if (emitted != null) emitChunk(requestId, emitted, source)
      }

      val finalText = accumulator.result()
      if (finalText.isEmpty()) {
        return mapOf(
          "available" to false,
          "reason" to "On-device Gemini Nano did not return a response.",
        )
      }

      val modelName = runCatching { extension.getModelName() }.getOrDefault("gemini-nano")
      mapOf(
        "available" to true,
        "text" to finalText,
        "inferenceSource" to "on_device",
        "runtime" to ANDROID_ON_DEVICE_RUNTIME,
        "modelName" to modelName,
      )
    } catch (_: Throwable) {
      mapOf(
        "available" to false,
        "reason" to "On-device Gemini Nano could not generate a response.",
      )
    }
  }

  @OptIn(PublicPreviewAPI::class)
  suspend fun generateCloudContent(
    requestId: String,
    prompt: String,
    systemInstruction: String?,
    config: RawFirebaseAiConfig,
    emitChunk: (String, String, String) -> Unit,
  ): Map<String, Any?> {
    val resolved = resolveFirebaseAppOptions(config)
    val defaultApp = FirebaseApp.getApps(context).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
    if (defaultApp == null && !resolved.hasCloudCredentials) {
      return mapOf(
        "available" to false,
        "reason" to "Firebase AI Logic cloud credentials are not configured.",
      )
    }

    return try {
      val app = resolveFirebaseApp(resolved)
      val instructionContent = systemInstruction?.trim()?.takeIf { it.isNotEmpty() }?.let { text ->
        content { text(text) }
      }
      val model = Firebase.ai(app = app, backend = resolveCloudBackend(resolved)).generativeModel(
        modelName = resolved.cloudModelName,
        systemInstruction = instructionContent,
        onDeviceConfig = OnDeviceConfig.IN_CLOUD,
      )
      val accumulator = FilteredStreamAccumulator(requiredSource = "in_cloud")
      model.generateContentStream(prompt).collect { response ->
        val source = if (response.inferenceSource == InferenceSource.ON_DEVICE) "on_device" else "in_cloud"
        val emitted = accumulator.append(response.text, source)
        if (emitted != null) emitChunk(requestId, emitted, source)
      }
      val finalText = accumulator.result()
      if (finalText.isEmpty()) {
        return mapOf(
          "available" to false,
          "reason" to "Firebase AI Logic cloud model did not return a response.",
        )
      }
      mapOf(
        "available" to true,
        "text" to finalText,
        "inferenceSource" to "in_cloud",
        "runtime" to FIREBASE_CLOUD_RUNTIME,
        "modelName" to resolved.cloudModelName,
      )
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (error: Throwable) {
      unavailable(
        formatFirebaseCloudFailureReason("Firebase AI Logic cloud inference failed.", error.message),
      )
    }
  }

  suspend fun generateMultimodalContent(
    requestId: String,
    prompt: String,
    systemInstruction: String?,
    audioBase64: String?,
    audioMimeType: String?,
    requestedResponseMimeType: String?,
    config: RawFirebaseAiConfig,
    emitChunk: (String, String, String) -> Unit,
  ): Map<String, Any?> {
    val resolved = resolveFirebaseAppOptions(config)
    if (!resolved.hasCloudCredentials && FirebaseApp.getApps(context).none { it.name == FirebaseApp.DEFAULT_APP_NAME }) {
      return unavailable("Firebase AI Logic cloud credentials are not configured.")
    }
    val schema = try {
      config.responseJsonSchema?.let(::decodeFirebaseAiResponseSchema)
    } catch (_: Exception) {
      return unavailable("Firebase AI Logic cannot use this response schema on Android.")
    }

    return try {
      val input = content {
        if (audioBase64 != null && audioMimeType != null) {
          val audio = Base64.decode(audioBase64, Base64.DEFAULT)
          require(audio.isNotEmpty())
          inlineData(audio, audioMimeType)
        }
        text(prompt)
      }
      val instruction = normalizeNonEmpty(systemInstruction)?.let { content { text(it) } }
      val model = Firebase.ai(app = resolveFirebaseApp(resolved), backend = resolveCloudBackend(resolved))
        .generativeModel(
          modelName = resolved.cloudModelName,
          systemInstruction = instruction,
          generationConfig = generationConfig {
            responseMimeType = requestedResponseMimeType
            responseSchema = schema
          },
        )
      val accumulator = FilteredStreamAccumulator(requiredSource = "in_cloud")
      model.generateContentStream(input).collect { response ->
        val delta = accumulator.append(response.text, "in_cloud")
        if (delta != null) emitChunk(requestId, delta, "in_cloud")
      }
      val text = accumulator.result()
      if (text.isEmpty()) return unavailable("Firebase AI Logic did not return a response.")
      mapOf(
        "available" to true,
        "text" to text,
        "inferenceSource" to "in_cloud",
        "runtime" to FIREBASE_CLOUD_RUNTIME,
        "modelName" to resolved.cloudModelName,
      )
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (error: Exception) {
      unavailable(
        formatFirebaseCloudFailureReason(
          "Firebase AI Logic multimodal generation failed.",
          error.message,
        ),
      )
    }
  }

  @OptIn(PublicPreviewAPI::class)
  suspend fun synthesizeSpeechAudio(
    text: String,
    voiceName: String?,
    config: RawFirebaseAiConfig,
  ): Map<String, Any?> {
    val resolved = resolveFirebaseAppOptions(config)
    if (!resolved.hasCloudCredentials && FirebaseApp.getApps(context).none { it.name == FirebaseApp.DEFAULT_APP_NAME }) {
      return unavailable("Firebase AI Logic cloud credentials are not configured.")
    }
    return try {
      val model = Firebase.ai(app = resolveFirebaseApp(resolved), backend = resolveCloudBackend(resolved))
        .generativeModel(
          modelName = resolved.ttsModelName,
          generationConfig = generationConfig {
            responseModalities = listOf(ResponseModality.AUDIO)
            speechConfig = SpeechConfig(voice = Voice(voiceName ?: "Kore"))
          },
        )
      val response = model.generateContent(text)
      val audio = response.candidates.asSequence().flatMap { it.content.parts.asSequence() }
        .filterIsInstance<InlineDataPart>()
        .firstOrNull { it.inlineData.isNotEmpty() && it.mimeType.startsWith("audio/", ignoreCase = true) }
        ?: return unavailable("Firebase AI Logic did not return speech audio.")
      val format = audio.mimeType.substringBefore(';').trim().lowercase()
      val isRawPcm = format == "audio/pcm" || format == "audio/l16"
      if (isRawPcm && audio.inlineData.size % 2 != 0) {
        return unavailable("Firebase AI Logic returned invalid 16-bit PCM audio.")
      }
      val bytes = if (isRawPcm) wrapPcm16ToWav(audio.inlineData) else audio.inlineData
      mapOf(
        "available" to true,
        "audioBase64" to Base64.encodeToString(bytes, Base64.NO_WRAP),
        "mimeType" to if (isRawPcm) "audio/wav" else audio.mimeType,
        "modelName" to resolved.ttsModelName,
      )
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (error: Exception) {
      unavailable(
        formatFirebaseCloudFailureReason(
          "Firebase AI Logic speech synthesis failed.",
          error.message,
        ),
      )
    }
  }

  private fun resolveCloudBackend(resolved: ResolvedFirebaseAppOptions): GenerativeBackend =
    if (resolved.cloudBackend == "google_ai") {
      GenerativeBackend.googleAI()
    } else {
      GenerativeBackend.agentPlatform(resolved.cloudLocation)
    }

  private fun unavailable(reason: String): Map<String, Any?> =
    mapOf("available" to false, "reason" to reason)

  @OptIn(PublicPreviewAPI::class)
  private fun createOnDeviceModel(
    resolved: ResolvedFirebaseAppOptions,
    systemInstruction: String?,
  ): GenerativeModel {
    val app = resolveFirebaseApp(resolved)
    val instructionContent = systemInstruction?.trim()?.takeIf { it.isNotEmpty() }?.let { text ->
      content { text(text) }
    }
    return Firebase.ai(app = app, backend = GenerativeBackend.googleAI()).generativeModel(
      modelName = resolved.cloudModelName,
      systemInstruction = instructionContent,
      onDeviceConfig = OnDeviceConfig(mode = InferenceMode.ONLY_ON_DEVICE),
    )
  }

  private fun resolveFirebaseApp(resolved: ResolvedFirebaseAppOptions): FirebaseApp = synchronized(appLock) {
    val existingDefault = FirebaseApp.getApps(context).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
    if (existingDefault != null) return existingDefault

    val existingNamed = FirebaseApp.getApps(context).firstOrNull { it.name == CUSTOM_APP_NAME }
    if (existingNamed != null) return existingNamed

    val optionsBuilder = FirebaseOptions.Builder()
      .setProjectId(resolved.projectId)
      .setApiKey(resolved.apiKey)
      .setApplicationId(resolved.appId)
    resolved.storageBucket?.let { optionsBuilder.setStorageBucket(it) }
    resolved.messagingSenderId?.let { optionsBuilder.setGcmSenderId(it) }
    return FirebaseApp.initializeApp(context, optionsBuilder.build(), CUSTOM_APP_NAME)
  }

  @OptIn(PublicPreviewAPI::class)
  private fun triggerBackgroundDownload(model: GenerativeModel) {
    if (!downloadStarted.compareAndSet(false, true)) return
    backgroundScope.launch {
      runCatching {
        model.onDeviceExtension?.download()?.collect { }
      }.onFailure {
        downloadStarted.set(false)
      }
    }
  }

  private companion object {
    const val CUSTOM_APP_NAME = "zappd-firebase-ai"
    val appLock = Any()
  }
}
