import {
  type BeatSpeechController,
  type BeatSpeechInput,
  type SpeechRun,
  type SpeechTransport,
} from './speechPlaybackContract';

type SpeechPlayback = (input: BeatSpeechInput, run: SpeechRun) => Promise<void>;

export function beatReadingTime(text: string): number {
  return Math.min(4500, Math.max(450, (text.length * 1000) / 18));
}

export function createBeatSpeechController(
  playAudio: SpeechPlayback,
  speak: SpeechPlayback,
): BeatSpeechController {
  let current: AbortController | undefined;
  let transport: SpeechTransport | undefined;
  let paused = false;
  return {
    async playBeat(input) {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      const abort = () => controller.abort();
      input.signal.addEventListener('abort', abort, { once: true });
      if (input.signal.aborted) abort();
      let last = -1;
      const run: SpeechRun = {
        signal: controller.signal,
        report(fraction) {
          if (
            !paused &&
            !controller.signal.aborted &&
            fraction > last &&
            Number.isFinite(fraction)
          ) {
            last = Math.min(1, fraction);
            input.onProgress(last);
          }
        },
        attach(next) {
          transport = next;
          if (paused) next.pause?.();
        },
        isPaused: () => paused,
      };
      try {
        controller.signal.throwIfAborted();
        run.report(0);
        if (input.prefetchedAudio !== undefined) {
          try {
            await playAudio(input, run);
            return;
          } catch {
            controller.signal.throwIfAborted();
          }
        }
        try {
          await speak(input, run);
        } catch {
          controller.signal.throwIfAborted();
          await playReadingTimer(run, input.reducedMotion ? 0 : beatReadingTime(input.text));
        }
      } finally {
        input.signal.removeEventListener('abort', abort);
        if (current === controller) {
          current = undefined;
          transport = undefined;
        }
      }
    },
    pause() {
      paused = true;
      transport?.pause?.();
    },
    resume() {
      paused = false;
      transport?.resume?.();
    },
    stop() {
      current?.abort();
      paused = false;
      transport = undefined;
    },
  };
}

export function playReadingTimer(run: SpeechRun, duration: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0;
    let elapsed = 0;
    let previous = performance.now();
    const abort = () => {
      cancelAnimationFrame(frame);
      reject(run.signal.reason);
    };
    function tick(now: number) {
      if (!run.isPaused()) {
        elapsed += Math.max(0, now - previous);
        run.report(duration === 0 ? 1 : Math.min(1, elapsed / duration));
        if (elapsed >= duration) {
          run.signal.removeEventListener('abort', abort);
          resolve();
          return;
        }
      }
      previous = now;
      frame = requestAnimationFrame(tick);
    }
    if (run.signal.aborted) abort();
    else {
      run.signal.addEventListener('abort', abort, { once: true });
      frame = requestAnimationFrame(tick);
    }
  });
}

export function playWithTransport(
  run: SpeechRun,
  start: (complete: () => void, fail: () => void) => SpeechTransport,
  update: (elapsed: number, fail: () => void) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame = 0;
    let elapsed = 0;
    let previous = performance.now();
    let transport: SpeechTransport | undefined;
    let settled = false;

    function finish(success: boolean) {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(frame);
      run.signal.removeEventListener('abort', fail);
      transport?.stop();
      if (success) {
        run.report(1);
        resolve();
      } else reject(new Error('Speech playback is unavailable.'));
    }

    function fail() {
      finish(false);
    }
    function tick(now: number) {
      if (!run.isPaused()) {
        elapsed += Math.max(0, now - previous);
        update(elapsed, fail);
      }
      previous = now;
      if (!settled) frame = requestAnimationFrame(tick);
    }

    if (run.signal.aborted) {
      fail();
      return;
    }
    run.signal.addEventListener('abort', fail, { once: true });
    try {
      transport = start(() => finish(true), fail);
      if (settled) transport.stop();
      else {
        run.attach(transport);
        frame = requestAnimationFrame(tick);
      }
    } catch {
      fail();
    }
  });
}
