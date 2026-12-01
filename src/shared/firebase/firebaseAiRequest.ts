export const FIREBASE_AI_PROVIDER_NAME = 'Firebase AI Logic';
export const DEFAULT_FIREBASE_AI_REQUEST_TIMEOUT_MS = 20000;

const MAX_DIAGNOSTIC_LENGTH = 240;
const QUOTA_ERROR_PATTERN = /\b429\b|RESOURCE_EXHAUSTED|prepayment|quota/i;
const AUTH_ERROR_PATTERN =
  /\b40[13]\b|UNAUTHENTICATED|PERMISSION_DENIED|app\s*check|appCheck|API_NOT_ENABLED|api-not-enabled/i;

type UnavailableRequest = { readonly available: false; readonly reason: string };

type FirebaseAiErrorDetails = {
  readonly status?: number;
  readonly statusText?: string;
  readonly code?: string;
  readonly message: string;
};

function sanitizeFirebaseAiErrorText(value: string): string {
  return value
    .replace(/([?&]key=)[^&\s]+/gi, '$1[redacted]')
    .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
    .replace(/^AI:\s*/i, '')
    .replace(/^Error fetching from https?:\/\/\S+?:\s*/i, '')
    .replace(/^\[\s*(\d{3})\s*(?:[^\]]*?)\]\s*/, 'HTTP $1: ')
    .replace(/\s*\(AI\/[a-z-]+\)\.?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateDiagnostic(text: string): string {
  if (text.length <= MAX_DIAGNOSTIC_LENGTH) return text;
  return `${text.slice(0, MAX_DIAGNOSTIC_LENGTH - 1).trimEnd()}…`;
}

function readOptionalString(record: object, key: string): string | undefined {
  const value: unknown = Reflect.get(record, key);
  return typeof value === 'string' ? value : undefined;
}

function readOptionalNumber(record: object, key: string): number | undefined {
  const value: unknown = Reflect.get(record, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function extractFirebaseAiErrorDetails(error: unknown): FirebaseAiErrorDetails | null {
  if (!(error instanceof Error)) return null;
  const code = readOptionalString(error, 'code');
  const rawCustomData: unknown = Reflect.get(error, 'customErrorData');
  const customData =
    rawCustomData !== null && typeof rawCustomData === 'object' ? rawCustomData : null;
  const status = customData === null ? undefined : readOptionalNumber(customData, 'status');
  const statusText = customData === null ? undefined : readOptionalString(customData, 'statusText');
  const sanitizedMessage = sanitizeFirebaseAiErrorText(error.message);
  const sanitizedStatusText =
    statusText === undefined ? undefined : sanitizeFirebaseAiErrorText(statusText);
  const message =
    sanitizedMessage ||
    [status !== undefined ? String(status) : undefined, sanitizedStatusText]
      .filter((part): part is string => Boolean(part))
      .join(' ');
  if (message.length === 0 && status === undefined && code === undefined) return null;
  return { status, statusText: sanitizedStatusText, code, message };
}

function appendDiagnosticDetail(prefix: string, detail: string): string {
  const cleanPrefix = prefix.replace(/\.$/, '');
  if (detail.length === 0) return `${cleanPrefix}.`;
  if (detail.toLowerCase().includes(cleanPrefix.toLowerCase())) {
    return truncateDiagnostic(detail);
  }
  return truncateDiagnostic(`${cleanPrefix}: ${detail}`);
}

export function formatFirebaseAiFailureReason(error: unknown, fallbackReason: string): string {
  const details = extractFirebaseAiErrorDetails(error);
  if (details === null) return fallbackReason;
  const combined = [
    details.status !== undefined ? String(details.status) : '',
    details.statusText ?? '',
    details.code ?? '',
    details.message,
  ].join(' ');
  if (details.status === 429 || QUOTA_ERROR_PATTERN.test(combined)) {
    return appendDiagnosticDetail(
      'Firebase AI Logic quota or billing is exhausted',
      details.message,
    );
  }
  if (details.status === 401 || details.status === 403 || AUTH_ERROR_PATTERN.test(combined)) {
    return appendDiagnosticDetail('Firebase AI Logic authorization failed', details.message);
  }
  if (details.message.length > 0) {
    return appendDiagnosticDetail(fallbackReason, details.message);
  }
  return fallbackReason;
}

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
  } catch (error) {
    return { available: false, reason: formatFirebaseAiFailureReason(error, failureReason) };
  } finally {
    controller.abort();
    clearTimeout(timer);
    if (onAbort !== undefined) signal?.removeEventListener('abort', onAbort);
  }
}
