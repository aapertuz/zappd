import { type CreateVoiceCaptureSession } from './voiceCaptureContract';

const formats = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

export function isVoiceCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined' &&
    formats.some((format) => MediaRecorder.isTypeSupported(format))
  );
}

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the voice recording.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result.split(',')[1] : undefined;
      if (result) resolve(result);
      else reject(new Error('The voice recording is empty. Try again.'));
    };
    reader.readAsDataURL(blob);
  });
}

export const createVoiceCaptureSession: CreateVoiceCaptureSession = async (signal) => {
  if (!isVoiceCaptureSupported())
    throw new Error('Voice recording is unavailable on this browser.');
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices
    .getUserMedia({ audio: true })
    .catch((error: unknown) => {
      if (
        error instanceof DOMException &&
        ['NotAllowedError', 'SecurityError'].includes(error.name)
      ) {
        throw new Error('Microphone access was denied. Allow access to ask by voice.');
      }
      throw new Error('The microphone is unavailable.');
    });
  const stopTracks = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    const mimeType = formats.find((format) => MediaRecorder.isTypeSupported(format));
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
      stopTracks();
    };
    const stopped = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = ({ data }) => {
        if (data.size > 0) chunks.push(data);
      };
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType.split(';')[0] }));
      recorder.onerror = () => {
        stopTracks();
        reject(new Error('Voice recording failed. Try again.'));
      };
    });
    void stopped.catch(() => undefined);
    recorder.start();
    const abort = () => stop();
    signal.addEventListener('abort', abort, { once: true });
    return {
      async finish() {
        try {
          stop();
          const blob = await stopped;
          signal.throwIfAborted();
          if (blob.size === 0) throw new Error('The voice recording is empty. Try again.');
          return { mimeType: blob.type, dataBase64: await readBase64(blob) };
        } finally {
          stopTracks();
          signal.removeEventListener('abort', abort);
        }
      },
      async cancel() {
        stop();
        signal.removeEventListener('abort', abort);
        await stopped.catch(() => undefined);
      },
    };
  } catch (error) {
    stopTracks();
    throw error;
  }
};
