const WAV_HEADER_SIZE = 44;
const PCM_SAMPLE_RATE = 24000;
const PCM_BYTES_PER_SAMPLE = 2;

export function ensurePlayableAudioPayload(
  dataBase64: string,
  mimeType: string,
): { readonly audioBase64: string; readonly mimeType: string } {
  const format = mimeType.split(';', 1)[0]?.trim().toLowerCase();
  if (format !== 'audio/pcm' && format !== 'audio/l16') {
    return { audioBase64: dataBase64, mimeType };
  }

  const pcm = atob(dataBase64);
  if (pcm.length % PCM_BYTES_PER_SAMPLE !== 0) throw new Error('Invalid 16-bit PCM audio length.');
  const header = new DataView(new ArrayBuffer(WAV_HEADER_SIZE));
  header.setUint32(0, 0x52494646);
  header.setUint32(4, 36 + pcm.length, true);
  header.setUint32(8, 0x57415645);
  header.setUint32(12, 0x666d7420);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, PCM_SAMPLE_RATE, true);
  header.setUint32(28, PCM_SAMPLE_RATE * PCM_BYTES_PER_SAMPLE, true);
  header.setUint16(32, PCM_BYTES_PER_SAMPLE, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461);
  header.setUint32(40, pcm.length, true);
  return {
    audioBase64: btoa(String.fromCharCode(...new Uint8Array(header.buffer)) + pcm),
    mimeType: 'audio/wav',
  };
}
