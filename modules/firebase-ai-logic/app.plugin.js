const { withGradleProperties } = require('expo/config-plugins');

const MINIMUM_ANDROID_SDK_VERSION = 26;

function withFirebaseAiLogicMinSdk(config) {
  return withGradleProperties(config, (gradleConfig) => {
    const existingIndex = gradleConfig.modResults.findIndex(
      (item) => item.type === 'property' && item.key === 'android.minSdkVersion',
    );
    if (existingIndex === -1) {
      gradleConfig.modResults.push({
        type: 'property',
        key: 'android.minSdkVersion',
        value: String(MINIMUM_ANDROID_SDK_VERSION),
      });
      return gradleConfig;
    }

    const existing = gradleConfig.modResults[existingIndex];
    const parsed = Number.parseInt(String(existing.value), 10);
    if (!Number.isFinite(parsed) || parsed < MINIMUM_ANDROID_SDK_VERSION) {
      gradleConfig.modResults[existingIndex] = {
        ...existing,
        value: String(MINIMUM_ANDROID_SDK_VERSION),
      };
    }
    return gradleConfig;
  });
}

module.exports = withFirebaseAiLogicMinSdk;
