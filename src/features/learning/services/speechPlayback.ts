import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

import { beatReadingTime, createBeatSpeechController, playWithTransport } from './beatSpeech';
import { type BeatSpeechController } from './speechPlaybackContract';

let tempClipSequence = 0;

function audioExtensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('mpeg') || normalized.includes('mp3')) return 'mp3';
  if (normalized.includes('mp4') || normalized.includes('aac') || normalized.includes('m4a')) {
    return 'm4a';
  }
  if (normalized.includes('ogg')) return 'ogg';
  return 'wav';
}

export function createBeatSpeechPlayback(): BeatSpeechController {
  return createBeatSpeechController(
    async ({ prefetchedAudio }, run) => {
      if (prefetchedAudio === undefined) return;
      await setAudioModeAsync({ playsInSilentMode: true });
      run.signal.throwIfAborted();
      const extension = audioExtensionForMimeType(prefetchedAudio.mimeType);
      const tempFile = new File(
        Paths.cache,
        `zappd-whiteboard-tts-${Date.now()}-${++tempClipSequence}.${extension}`,
      );
      await tempFile.write(prefetchedAudio.audioBase64, { encoding: 'base64' });
      run.signal.throwIfAborted();
      const player = createAudioPlayer({ uri: tempFile.uri }, { updateInterval: 50 });
      try {
        await playWithTransport(
          run,
          (complete) => {
            const subscription = player.addListener('playbackStatusUpdate', (status) => {
              if (status.didJustFinish) complete();
            });
            if (!run.isPaused()) player.play();
            return {
              pause: () => player.pause(),
              resume: () => player.play(),
              stop: () => subscription.remove(),
            };
          },
          (elapsed, fail) => {
            if (player.isLoaded && player.duration > 0) {
              run.report(player.currentTime / player.duration);
              if (elapsed > player.duration * 1000 + 5000) fail();
            } else if (elapsed > 5000) {
              fail();
            }
          },
        );
      } finally {
        player.remove();
        try {
          if (tempFile.exists) tempFile.delete();
        } catch {}
      }
    },
    async ({ text }, run) => {
      const expected = beatReadingTime(text);
      let started = false;
      let spokenUntil = 0;
      await playWithTransport(
        run,
        (complete, fail) => {
          let revision = 0;
          const speak = () => {
            const current = ++revision;
            const offset = spokenUntil;
            Speech.speak(text.slice(offset), {
              onStart: () => {
                if (current === revision) started = true;
              },
              onBoundary: (event: unknown) => {
                if (
                  current === revision &&
                  typeof event === 'object' &&
                  event !== null &&
                  'charIndex' in event &&
                  typeof event.charIndex === 'number'
                ) {
                  spokenUntil = offset + event.charIndex;
                }
              },
              onDone: () => {
                if (current === revision) complete();
              },
              onError: () => {
                if (current === revision) fail();
              },
              onStopped: () => {
                if (current === revision) fail();
              },
            });
          };
          const stop = () => {
            revision++;
            void Speech.stop().catch(() => undefined);
          };
          if (!run.isPaused()) speak();
          return {
            pause:
              Platform.OS === 'android'
                ? stop
                : () => {
                    void Speech.pause().catch(fail);
                  },
            resume:
              Platform.OS === 'android'
                ? speak
                : () => {
                    if (revision === 0) speak();
                    else void Speech.resume().catch(fail);
                  },
            stop,
          };
        },
        (elapsed, fail) => {
          if (started)
            run.report(Math.min(0.95, Math.max(elapsed / expected, spokenUntil / text.length)));
          if (elapsed > (started ? expected * 4 + 3000 : 2000)) fail();
        },
      );
    },
  );
}
