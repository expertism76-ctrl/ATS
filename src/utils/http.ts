export interface ApiHealthStatus {
  ok: boolean;
  service?: string;
  viteReady?: boolean;
  geminiConfigured?: boolean;
  firebaseConfigured?: boolean;
}

export class ApiHttpError extends Error {
  statusCode: number;
  details?: string;
  stage?: string;
  isServerStarting: boolean;

  constructor(params: {
    message: string;
    statusCode: number;
    details?: string;
    stage?: string;
    isServerStarting?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiHttpError';
    this.statusCode = params.statusCode;
    this.details = params.details;
    this.stage = params.stage;
    this.isServerStarting = Boolean(params.isServerStarting);
  }
}

export function isServerStartingPayload(rawText: string): boolean {
  const lower = rawText.toLowerCase();
  return (
    lower.includes('starting server') ||
    lower.includes('please wait while your application starts') ||
    lower.includes('issue during the build process')
  );
}

export async function parseApiJsonResponse<T>(
  res: Response,
  fallbackErrorMessage = 'Request failed.'
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new ApiHttpError({
        message: `${fallbackErrorMessage} (HTTP ${res.status})`,
        statusCode: res.status,
      });
    }
    return {} as T;
  }

  let parsed: (T & { error?: string; details?: string; stage?: string; statusCode?: number }) | null = null;
  let parseSucceeded = false;

  try {
    parsed = JSON.parse(trimmed) as T & {
      error?: string;
      details?: string;
      stage?: string;
      statusCode?: number;
    };
    parseSucceeded = true;
  } catch {
    parseSucceeded = false;
  }

  if (!parseSucceeded || parsed === null) {
    if (isServerStartingPayload(trimmed)) {
      throw new ApiHttpError({
        message: 'Backend server is still starting up. Please wait a moment and retry.',
        statusCode: res.status || 503,
        details: 'Reverse proxy returned a server-starting HTML interstitial instead of JSON.',
        isServerStarting: true,
      });
    }

    const strippedText = trimmed
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (res.status === 413) {
      throw new ApiHttpError({
        message: 'Uploaded file is too large for the server (max 12 MB).',
        statusCode: 413,
      });
    }
    if (res.status === 502 || res.status === 504) {
      throw new ApiHttpError({
        message: `Server gateway timeout or temporary unavailability (HTTP ${res.status}). Please try again.`,
        statusCode: res.status,
        isServerStarting: true,
      });
    }

    const snippet = strippedText ? strippedText.slice(0, 180) : `HTTP ${res.status}`;
    throw new ApiHttpError({
      message: `${fallbackErrorMessage}: ${snippet}`,
      statusCode: res.status || 500,
      details: snippet,
    });
  }

  if (!res.ok) {
    const statusCode = typeof parsed.statusCode === 'number' ? parsed.statusCode : res.status;
    const msg =
      typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `${fallbackErrorMessage} (HTTP ${statusCode})`;
    throw new ApiHttpError({
      message: msg,
      statusCode,
      details: typeof parsed.details === 'string' ? parsed.details : undefined,
      stage: typeof parsed.stage === 'string' ? parsed.stage : undefined,
    });
  }

  return parsed;
}

export async function checkApiHealth(timeoutMs = 4000): Promise<ApiHealthStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const text = await res.text();
    if (!res.ok || !text.trim() || isServerStartingPayload(text)) {
      return null;
    }
    const parsed = JSON.parse(text) as ApiHealthStatus;
    return parsed?.ok ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function waitForApiReady(options?: {
  maxWaitMs?: number;
  pollIntervalMs?: number;
  onWaiting?: (attempt: number, elapsedMs: number) => void;
}): Promise<ApiHealthStatus> {
  const maxWaitMs = options?.maxWaitMs ?? 20000;
  const pollIntervalMs = options?.pollIntervalMs ?? 1200;
  const startedAt = Date.now();
  let attempt = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    attempt += 1;
    const health = await checkApiHealth();
    if (health?.ok) {
      return health;
    }
    options?.onWaiting?.(attempt, Date.now() - startedAt);
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new ApiHttpError({
    message: 'Backend API did not become ready in time. Please wait a few seconds or restart the server.',
    statusCode: 503,
    stage: 'health-check',
    isServerStarting: true,
  });
}
