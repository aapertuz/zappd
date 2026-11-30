import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { File } from 'expo-file-system';

import { type CreateVoiceCaptureSession } from './voiceCaptureContract';

function deleteRecordingFile(uri: string | null) {
  if (uri === null) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {}
}

export function isVoiceCaptureSupported(): boolean {
  return typeof AudioModule.AudioRecorder === 'function';
}

export const createVoiceCaptureSession: CreateVoiceCaptureSession = async (signal) => {
  signal.throwIfAborted();
  const permission = await requestRecordingPermissionsAsync();
  signal.throwIfAborted();
  if (!permission.granted) {
    throw new Error('Microphone access was denied. Allow access to ask by voice.');
  }

  const recorder = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
  let prepared = false;
  let stopping: Promise<string | null> | undefined;
  const stop = () => {
    stopping ??= (async () => {
      try {
        if (prepared) await recorder.stop();
        return recorder.uri;
      } finally {
        recorder.release();
        await setAudioModeAsync({ allowsRecording: false });
      }
    })();
    return stopping;
  };

  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    signal.throwIfAborted();
    await recorder.prepareToRecordAsync();
    prepared = true;
    signal.throwIfAborted();
    recorder.record();
  } catch (error) {
    const uri = await stop().catch(() => null);
    deleteRecordingFile(uri);
    throw error;
  }

  return {
    async finish() {
      const uri = await stop();
      try {
        signal.throwIfAborted();
        if (uri === null) throw new Error('The voice recording is empty. Try again.');
        const dataBase64 = await new File(uri).base64();
        signal.throwIfAborted();
        if (!dataBase64) throw new Error('The voice recording is empty. Try again.');
        return { mimeType: 'audio/mp4', dataBase64 };
      } finally {
        deleteRecordingFile(uri);
      }
    },
    async cancel() {
      const uri = await stop();
      deleteRecordingFile(uri);
    },
  };
};
