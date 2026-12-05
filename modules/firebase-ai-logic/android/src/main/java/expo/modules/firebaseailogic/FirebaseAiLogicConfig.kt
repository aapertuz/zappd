package expo.modules.firebaseailogic

import java.nio.ByteBuffer
import java.nio.ByteOrder

const val ANDROID_ON_DEVICE_RUNTIME = "android_gemini_nano"
const val FIREBASE_CLOUD_RUNTIME = "firebase_ai_logic_cloud"
const val DEFAULT_CLOUD_MODEL_NAME = "gemini-3.8-flash"
const val DEFAULT_TTS_MODEL_NAME = "gemini-3.8-flash-lite-tts"
const val DEFAULT_CLOUD_BACKEND = "agent_platform"
const val DEFAULT_CLOUD_LOCATION = "global"

private const val FALLBACK_PROJECT_ID = "zappd-7e788"
private const val FALLBACK_ON_DEVICE_APP_ID = "1:000000000000:android:0000000000000000000000"
private const val FALLBACK_ON_DEVICE_API_KEY = "zappd-on-device-placeholder-key"
private val QUERY_KEY_REGEX = Regex("([?&]key=)[^&\\s]+", RegexOption.IGNORE_CASE)
private val GOOGLE_API_KEY_REGEX = Regex("AIza[0-9A-Za-z_-]+")
private val WHITESPACE_REGEX = Regex("\\s+")

data class RawFirebaseAiConfig(
  val projectId: String? = null,
  val apiKey: String? = null,
  val appId: String? = null,
  val storageBucket: String? = null,
  val messagingSenderId: String? = null,
  val cloudModelName: String? = null,
  val ttsModelName: String? = null,
  val cloudBackend: String? = null,
  val cloudLocation: String? = null,
  val responseJsonSchema: String? = null,
)

data class ResolvedFirebaseAppOptions(
  val projectId: String,
  val apiKey: String,
  val appId: String,
  val storageBucket: String?,
  val messagingSenderId: String?,
  val cloudModelName: String,
  val hasCloudCredentials: Boolean,
  val ttsModelName: String = DEFAULT_TTS_MODEL_NAME,
  val cloudBackend: String = DEFAULT_CLOUD_BACKEND,
  val cloudLocation: String = DEFAULT_CLOUD_LOCATION,
)

enum class AndroidOnDeviceStatus {
  AVAILABLE,
  DOWNLOADABLE,
  DOWNLOADING,
  UNAVAILABLE,
  UNSUPPORTED,
}

data class AvailabilityPayload(
  val available: Boolean,
  val status: String,
  val runtime: String,
  val reason: String?,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "available" to available,
    "status" to status,
    "runtime" to runtime,
    "reason" to reason,
  )
}

fun normalizeNonEmpty(value: String?): String? = value?.trim()?.takeIf { it.isNotEmpty() }

fun formatFirebaseCloudFailureReason(fallback: String, detail: String?): String {
  val raw = normalizeNonEmpty(detail) ?: return fallback
  val sanitized = raw
    .replace(QUERY_KEY_REGEX, "$1[redacted]")
    .replace(GOOGLE_API_KEY_REGEX, "[redacted]")
    .replace(WHITESPACE_REGEX, " ")
    .trim()
  if (sanitized.isEmpty()) return fallback
  val base = fallback.removeSuffix(".")
  val combined = "$base: $sanitized"
  return if (combined.length <= 240) combined else "${combined.take(239).trimEnd()}…"
}

fun resolveFirebaseAppOptions(config: RawFirebaseAiConfig): ResolvedFirebaseAppOptions {
  val explicitProjectId = normalizeNonEmpty(config.projectId)
  val explicitApiKey = normalizeNonEmpty(config.apiKey)
  val explicitAppId = normalizeNonEmpty(config.appId)
  val cloudModelName = normalizeNonEmpty(config.cloudModelName) ?: DEFAULT_CLOUD_MODEL_NAME
  val cloudBackend =
    if (normalizeNonEmpty(config.cloudBackend)?.lowercase() == "google_ai") {
      "google_ai"
    } else {
      DEFAULT_CLOUD_BACKEND
    }
  val cloudLocation = normalizeNonEmpty(config.cloudLocation) ?: DEFAULT_CLOUD_LOCATION
  val isEmulatorKey = explicitApiKey == "local-emulator-api-key"
  val isEmulatorApp = explicitAppId == "zappd-local-emulator"
  val hasCloudCredentials =
    explicitProjectId != null &&
      explicitApiKey != null &&
      explicitAppId != null &&
      !isEmulatorKey &&
      !isEmulatorApp

  return ResolvedFirebaseAppOptions(
    projectId = explicitProjectId ?: FALLBACK_PROJECT_ID,
    apiKey = explicitApiKey ?: FALLBACK_ON_DEVICE_API_KEY,
    appId = explicitAppId ?: FALLBACK_ON_DEVICE_APP_ID,
    storageBucket = normalizeNonEmpty(config.storageBucket),
    messagingSenderId = normalizeNonEmpty(config.messagingSenderId),
    cloudModelName = cloudModelName,
    hasCloudCredentials = hasCloudCredentials,
    ttsModelName = normalizeNonEmpty(config.ttsModelName) ?: DEFAULT_TTS_MODEL_NAME,
    cloudBackend = cloudBackend,
    cloudLocation = cloudLocation,
  )
}

fun wrapPcm16ToWav(pcm: ByteArray, sampleRate: Int = 24000, channels: Int = 1): ByteArray {
  val blockAlignment = channels * 2
  return ByteBuffer.allocate(44 + pcm.size).order(ByteOrder.LITTLE_ENDIAN)
    .put("RIFF".encodeToByteArray())
    .putInt(36 + pcm.size)
    .put("WAVEfmt ".encodeToByteArray())
    .putInt(16)
    .putShort(1)
    .putShort(channels.toShort())
    .putInt(sampleRate)
    .putInt(sampleRate * blockAlignment)
    .putShort(blockAlignment.toShort())
    .putShort(16)
    .put("data".encodeToByteArray())
    .putInt(pcm.size)
    .put(pcm)
    .array()
}

fun mapAndroidOnDeviceAvailability(status: AndroidOnDeviceStatus): AvailabilityPayload =
  when (status) {
    AndroidOnDeviceStatus.AVAILABLE -> AvailabilityPayload(
      available = true,
      status = "available",
      runtime = ANDROID_ON_DEVICE_RUNTIME,
      reason = null,
    )
    AndroidOnDeviceStatus.DOWNLOADABLE -> AvailabilityPayload(
      available = false,
      status = "downloadable",
      runtime = ANDROID_ON_DEVICE_RUNTIME,
      reason = "On-device Gemini Nano model is downloading and not ready yet.",
    )
    AndroidOnDeviceStatus.DOWNLOADING -> AvailabilityPayload(
      available = false,
      status = "downloading",
      runtime = ANDROID_ON_DEVICE_RUNTIME,
      reason = "On-device Gemini Nano model is still downloading.",
    )
    AndroidOnDeviceStatus.UNAVAILABLE -> AvailabilityPayload(
      available = false,
      status = "unavailable",
      runtime = ANDROID_ON_DEVICE_RUNTIME,
      reason = "On-device Gemini Nano model is unavailable on this Android device.",
    )
    AndroidOnDeviceStatus.UNSUPPORTED -> AvailabilityPayload(
      available = false,
      status = "unsupported",
      runtime = ANDROID_ON_DEVICE_RUNTIME,
      reason = "On-device Gemini Nano requires Android 8.0 (API 26) or later.",
    )
  }

class FilteredStreamAccumulator(private val requiredSource: String) {
  private val buffer = StringBuilder()

  fun append(chunkText: String?, source: String): String? {
    if (source != requiredSource || chunkText.isNullOrEmpty()) return null
    buffer.append(chunkText)
    return chunkText
  }

  fun result(): String = buffer.toString().trim()
}
