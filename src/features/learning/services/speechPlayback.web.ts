import { beatReadingTime, createBeatSpeechController, playWithTransport } from './beatSpeech';
import { type BeatSpeechController } from './speechPlaybackContract';

export function createBeatSpeechPlayback(): BeatSpeechController {
  return createBeatSpeechController(
    async ({ prefetchedAudio }, run) => {
      if (prefetchedAudio === undefined) return;
      const bytes = Uint8Array.from(atob(prefetchedAudio.audioBase64), (character) =>
        character.charCodeAt(0),
      );
      const url = URL.createObjectURL(new Blob([bytes], { type: prefetchedAudio.mimeType }));
      try {
        const audio = new Audio(url);
        await playWithTransport(
          run,
          (complete, fail) => {
            const play = () => {
              void audio.play().catch(fail);
            };
            audio.onended = complete;
            audio.onerror = fail;
            if (!run.isPaused()) play();
            return {
              pause: () => audio.pause(),
              resume: play,
              stop() {
                audio.onended = null;
                audio.onerror = null;
                audio.pause();
                audio.removeAttribute('src');
                audio.load();
              },
            };
          },
          (elapsed, fail) => {
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
              run.report(audio.currentTime / audio.duration);
              if (elapsed > audio.duration * 1000 + 5000) fail();
            } else if (elapsed > 5000) fail();
          },
        );
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    async ({ text }, run) => {
      const speech = window.speechSynthesis;
      if (!speech || speech.getVoices().length === 0) throw new Error('No browser speech voice.');
      const utterance = new SpeechSynthesisUtterance(text);
      const expected = beatReadingTime(text);
      let started = false;
      await playWithTransport(
        run,
        (complete, fail) => {
          utterance.onstart = () => {
            started = true;
          };
          utterance.onend = complete;
          utterance.onerror = fail;
          speech.speak(utterance);
          return {
            pause: () => speech.pause(),
            resume: () => speech.resume(),
            stop() {
              utterance.onend = null;
              utterance.onerror = null;
              speech.cancel();
              speech.resume();
            },
          };
        },
        (elapsed, fail) => {
          if (started) run.report(Math.min(0.95, elapsed / expected));
          if (elapsed > (started ? expected * 4 + 3000 : 1600)) fail();
        },
      );
    },
  );
}
