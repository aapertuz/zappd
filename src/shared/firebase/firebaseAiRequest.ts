export const FIREBASE_AI_PROVIDER_NAME = 'Firebase AI Logic';
export const DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS = 20000;

type UnavailableRequest = { readonly available: false; readonly reason: string };

export async function runFirebaseAiRequest<T>(
  signal: AbortSignal | undefined,
  timeoutMs: number,
  failureReason: string,
  operation: (requestSignal: AbortSignal) => Promise<T>,
): Promise<T | UnavailableRequest> {
  const aborted: UnavailableRequest = {
    available: false,
    reason: 'Firebase AI Logic request was aborted.',
  };
  if (signal?.aborted) return aborted;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<UnavailableRequest>((resolve) => {
    onAbort = () => {
      resolve(aborted);
      controller.abort();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      resolve({ available: false, reason: 'Firebase AI Logic request timed out.' });
      controller.abort();
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(controller.signal), stop]);
  } catch {
    return { available: false, reason: failureReason };
  } finally {
    controller.abort();
    clearTimeout(timer);
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort);
  }
}
