import {
  Host,
  Icon,
  Row,
  Spacer,
  TextInput,
  type TextInputRef,
  type UniversalStyle,
  useNativeState,
} from '@expo/ui';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';

import arrowUpIcon from '../assets/arrow-up.xml';
import { CANVAS_COLORS, CANVAS_LAYOUT } from '../constants/canvasTokens';
import { type CanvasViewProps } from '../types';

const SEND_ICON = Icon.select({ ios: 'arrow.up', android: arrowUpIcon });

function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

const NATIVE_INPUT_STYLE: UniversalStyle = {
  width: '100%',
  paddingVertical: 8,
};

const SEND_BUTTON_STYLE: UniversalStyle = {
  width: CANVAS_LAYOUT.buttonSize,
  height: CANVAS_LAYOUT.buttonSize,
  borderRadius: CANVAS_LAYOUT.buttonSize / 2,
  backgroundColor: CANVAS_COLORS.primaryButton,
};

export function CanvasView({
  draft,
  placeholder = 'Describe a CAD assembly to explore...',
  canSubmit,
  voiceState = 'idle',
  voiceDurationSec = 0,
  onStartVoice,
  onFinishVoice,
  onCancelVoice,
  surfaceContent,
  onBackToCatalog,
  notice,
  onDismissNotice,
  onDraftChange,
  onSubmit,
}: CanvasViewProps) {
  const [textInput, setTextInput] = useState<TextInputRef | null>(null);
  const textState = useNativeState(draft);

  useEffect(() => {
    if (draft === '' && textState.get() !== '') {
      textState.set('');
      textInput?.clear();
    }
  }, [draft, textInput, textState]);

  function handleSubmit() {
    if (voiceState !== 'idle' || !canSubmit) return;
    onSubmit();
    textState.set('');
    textInput?.clear();
  }

  function handleDismissKeyboard() {
    textInput?.blur();
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        {onBackToCatalog !== undefined && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to assemblies"
            onPress={onBackToCatalog}
            style={styles.catalogBack}>
            <Text style={styles.catalogBackText}>← Assemblies</Text>
          </Pressable>
        )}
        {surfaceContent !== undefined && surfaceContent !== null ? (
          <View style={styles.dismissArea}>{surfaceContent}</View>
        ) : (
          <Pressable style={styles.dismissArea} onPress={handleDismissKeyboard} />
        )}
        <View style={styles.composerDock}>
          {notice !== null ? (
            <View style={styles.notice}>
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={styles.noticeText}>
                {notice}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss notice"
                onPress={onDismissNotice}
                hitSlop={8}
                style={styles.dismissNotice}>
                <Text style={styles.dismissNoticeText}>×</Text>
              </Pressable>
            </View>
          ) : null}
          {voiceState === 'recording' ? (
            <View style={[styles.composer, styles.composerRecording]}>
              <View style={styles.voiceStatus}>
                <View style={styles.voiceDot} />
                <Text accessibilityLiveRegion="polite" style={styles.voiceStatusText}>
                  Listening {formatVoiceDuration(voiceDurationSec)}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel voice recording"
                onPress={onCancelVoice}
                style={({ pressed }) => [styles.voiceCancelButton, pressed && styles.voicePressed]}>
                <Text style={styles.voiceCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Finish voice recording"
                onPress={onFinishVoice}
                style={({ pressed }) => [styles.voiceFinishButton, pressed && styles.voicePressed]}>
                <Text style={styles.voiceFinishText}>Finish</Text>
              </Pressable>
            </View>
          ) : voiceState === 'submitting' ? (
            <View style={[styles.composer, styles.composerVoice]}>
              <Text accessibilityLiveRegion="polite" style={styles.voiceStatusText}>
                Sending voice…
              </Text>
            </View>
          ) : (
            <View style={styles.composer}>
              <Host style={styles.inputHost} matchContents={{ vertical: true }} colorScheme="dark">
                <TextInput
                  ref={setTextInput}
                  value={textState}
                  onChangeText={onDraftChange}
                  multiline
                  returnKeyType="send"
                  onSubmitEditing={handleSubmit}
                  cursorColor={CANVAS_COLORS.text}
                  accessibilityLabel="Prompt input"
                  placeholder={placeholder}
                  textStyle={{
                    color: CANVAS_COLORS.text,
                    fontSize: CANVAS_LAYOUT.inputFontSize,
                    lineHeight: CANVAS_LAYOUT.inputLineHeight,
                  }}
                  style={NATIVE_INPUT_STYLE}
                />
              </Host>
              {onStartVoice !== undefined ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Ask by voice"
                  onPress={onStartVoice}
                  style={({ pressed }) => [styles.voiceButton, pressed && styles.voicePressed]}>
                  <Svg
                    width={18}
                    height={18}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke={CANVAS_COLORS.primaryButton}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round">
                    <Rect x="9" y="2" width="6" height="12" rx="3" />
                    <Path d="M5 10a7 7 0 0 0 14 0" />
                    <Path d="M12 19v3" />
                  </Svg>
                </Pressable>
              ) : null}
              <Host
                matchContents
                colorScheme="dark"
                accessibilityRole="button"
                accessibilityLabel="Send">
                <Row alignment="center" onPress={handleSubmit} style={SEND_BUTTON_STYLE}>
                  <Spacer flexible />
                  <Icon
                    name={SEND_ICON}
                    size={18}
                    color={canSubmit ? CANVAS_COLORS.buttonIcon : CANVAS_COLORS.buttonIconMuted}
                    accessibilityLabel="Send"
                  />
                  <Spacer flexible />
                </Row>
              </Host>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: CANVAS_COLORS.background,
  },
  keyboardContainer: {
    flex: 1,
  },
  catalogBack: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
    margin: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#F5C45155',
    borderRadius: 24,
    backgroundColor: '#12110EE6',
  },
  catalogBackText: {
    color: '#FAF6ED',
    fontSize: 13,
    fontWeight: '600',
  },
  dismissArea: {
    flex: 1,
  },
  composerDock: {
    width: '100%',
    maxWidth: CANVAS_LAYOUT.composerMaxWidth,
    alignSelf: 'center',
    paddingHorizontal: CANVAS_LAYOUT.composerHorizontalInset,
    paddingBottom: 12,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 4,
    backgroundColor: '#211b12',
    borderColor: CANVAS_COLORS.composerBorder,
    borderWidth: 1,
    borderRadius: 16,
  },
  noticeText: {
    flex: 1,
    color: '#f4dfad',
    fontSize: 13,
    lineHeight: 19,
  },
  dismissNotice: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissNoticeText: {
    color: '#f4dfad',
    fontSize: 22,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: CANVAS_LAYOUT.composerGap,
    backgroundColor: CANVAS_COLORS.composerSurface,
    borderRadius: CANVAS_LAYOUT.composerCornerRadius,
    borderWidth: 1,
    borderColor: CANVAS_COLORS.composerBorder,
    paddingLeft: CANVAS_LAYOUT.composerInnerPaddingStart,
    paddingRight: CANVAS_LAYOUT.composerInnerPaddingEnd,
    paddingVertical: CANVAS_LAYOUT.composerInnerPaddingVertical,
    boxShadow: `0px 4px 12px ${CANVAS_COLORS.composerShadow}`,
  },
  inputHost: {
    flex: 1,
    maxHeight: CANVAS_LAYOUT.inputLineHeight * CANVAS_LAYOUT.inputMaxLines + 16,
    overflow: 'hidden',
  },
  composerVoice: {
    alignItems: 'center',
    minHeight: 56,
  },
  composerRecording: {
    alignItems: 'center',
    borderColor: '#F871718F',
  },
  voiceButton: {
    width: CANVAS_LAYOUT.buttonSize,
    height: CANVAS_LAYOUT.buttonSize,
    borderRadius: CANVAS_LAYOUT.buttonSize / 2,
    borderWidth: 1,
    borderColor: '#F5C45142',
    backgroundColor: '#F5C45114',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceStatus: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
  },
  voiceDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#F87171',
  },
  voiceStatusText: {
    color: CANVAS_COLORS.text,
    fontSize: 14,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  voiceCancelButton: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#F5C4513D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceCancelText: {
    color: '#D9CDB9',
    fontSize: 13,
    fontWeight: '600',
  },
  voiceFinishButton: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: CANVAS_COLORS.primaryButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceFinishText: {
    color: CANVAS_COLORS.buttonIcon,
    fontSize: 13,
    fontWeight: '600',
  },
  voicePressed: {
    opacity: 0.78,
  },
});
