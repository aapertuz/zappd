package expo.modules.firebaseailogic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FirebaseAiLogicConfigTest {
  @Test
  fun resolvesTtsModelDefaultAndOverride() {
    assertEquals("gemini-3.8-flash-lite-tts", resolveFirebaseAppOptions(RawFirebaseAiConfig()).ttsModelName)
    assertEquals("gemini-3.8-flash-lite-tts", resolveFirebaseAppOptions(RawFirebaseAiConfig(ttsModelName = " ")).ttsModelName)
    assertEquals("test-tts", resolveFirebaseAppOptions(RawFirebaseAiConfig(ttsModelName = " test-tts ")).ttsModelName)
  }

  @Test
  fun resolvesCloudBackendAndLocationDefaultsAndOverrides() {
    val defaults = resolveFirebaseAppOptions(RawFirebaseAiConfig())
    assertEquals(DEFAULT_CLOUD_BACKEND, defaults.cloudBackend)
    assertEquals(DEFAULT_CLOUD_LOCATION, defaults.cloudLocation)

    val googleAi = resolveFirebaseAppOptions(
      RawFirebaseAiConfig(cloudBackend = " GOOGLE_AI ", cloudLocation = " us-central1 "),
    )
    assertEquals("google_ai", googleAi.cloudBackend)
    assertEquals("us-central1", googleAi.cloudLocation)

    val fallback = resolveFirebaseAppOptions(
      RawFirebaseAiConfig(cloudBackend = "unknown", cloudLocation = "  "),
    )
    assertEquals("agent_platform", fallback.cloudBackend)
    assertEquals("global", fallback.cloudLocation)
  }

  @Test
  fun formatsCloudFailureReasonWithRedactionAndFallback() {
    val formatted = formatFirebaseCloudFailureReason(
      "Firebase AI Logic multimodal generation failed.",
      "Request failed https://example.test/v1?key=AIzaSecret123&alt=sse\nstatus 429",
    )
    assertTrue(formatted.startsWith("Firebase AI Logic multimodal generation failed: "))
    assertFalse(formatted.contains("AIzaSecret123"))
    assertTrue(formatted.contains("status 429"))
    assertEquals(
      "Fallback failed.",
      formatFirebaseCloudFailureReason("Fallback failed.", "   "),
    )
  }

  @Test
  fun wrapsPcmWithRiffHeaderAndPreservesSamples() {
    val expected = "RIFF".encodeToByteArray() + byteArrayOf(40, 0, 0, 0) +
      "WAVEfmt ".encodeToByteArray() +
      byteArrayOf(16, 0, 0, 0, 1, 0, 1, 0, 192.toByte(), 93, 0, 0, 128.toByte(), 187.toByte(), 0, 0, 2, 0, 16, 0) +
      "data".encodeToByteArray() + byteArrayOf(4, 0, 0, 0, 1, 2, 3, 4)
    assertArrayEquals(expected, wrapPcm16ToWav(byteArrayOf(1, 2, 3, 4)))
  }

  @Test
  fun resolvesOnDeviceFallbackWithoutCloudCredentials() {
    val resolved = resolveFirebaseAppOptions(
      RawFirebaseAiConfig(
        projectId = "  ",
        apiKey = "local-emulator-api-key",
        appId = "zappd-local-emulator",
      ),
    )

    assertEquals("zappd-7e788", resolved.projectId)
    assertEquals(DEFAULT_CLOUD_MODEL_NAME, resolved.cloudModelName)
    assertFalse(resolved.hasCloudCredentials)
  }

  @Test
  fun recognizesCompleteCloudCredentials() {
    val resolved = resolveFirebaseAppOptions(
      RawFirebaseAiConfig(
        projectId = "zappd-prod",
        apiKey = "AIzaRealKey123",
        appId = "1:123456:android:abcdef",
        cloudModelName = "gemini-2.5-flash-lite",
      ),
    )

    assertEquals("zappd-prod", resolved.projectId)
    assertEquals("gemini-2.5-flash-lite", resolved.cloudModelName)
    assertTrue(resolved.hasCloudCredentials)
  }

  @Test
  fun mapsAndroidOnDeviceStatusesToCanonicalPayloads() {
    val available = mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.AVAILABLE)
    assertTrue(available.available)
    assertEquals("available", available.status)
    assertEquals(ANDROID_ON_DEVICE_RUNTIME, available.runtime)
    assertNull(available.reason)

    val downloadable = mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.DOWNLOADABLE)
    assertFalse(downloadable.available)
    assertEquals("downloadable", downloadable.status)
    assertTrue(downloadable.reason?.contains("Gemini Nano") == true)

    val unsupported = mapAndroidOnDeviceAvailability(AndroidOnDeviceStatus.UNSUPPORTED)
    assertFalse(unsupported.available)
    assertEquals("unsupported", unsupported.status)
    assertTrue(unsupported.reason?.contains("API 26") == true)
  }

  @Test
  fun filtersAndAccumulatesChunksByInferenceSource() {
    val accumulator = FilteredStreamAccumulator(requiredSource = "on_device")

    assertEquals("The brushless motor", accumulator.append("The brushless motor", "on_device"))
    assertNull(accumulator.append("cloud leak", "in_cloud"))
    assertNull(accumulator.append("", "on_device"))
    assertEquals(" drives the propeller.", accumulator.append(" drives the propeller.", "on_device"))
    assertEquals("The brushless motor drives the propeller.", accumulator.result())
  }
}
