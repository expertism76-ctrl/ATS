export async function parseApiJsonResponse<T>(
  res: Response,
  fallbackErrorMessage = 'Request failed.'
): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackErrorMessage} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  let parsed: (T & { error?: string }) | null = null;
  let parseSucceeded = false;

  try {
    parsed = JSON.parse(trimmed) as T & { error?: string };
    parseSucceeded = true;
  } catch {
    parseSucceeded = false;
  }

  if (!parseSucceeded || parsed === null) {
    const strippedText = trimmed
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (res.status === 413) {
      throw new Error('Uploaded file is too large for the server (max 12 MB).');
    }
    if (res.status === 502 || res.status === 504) {
      throw new Error(
        `Server gateway timeout or temporary unavailability (HTTP ${res.status}). Please try again.`
      );
    }

    const snippet = strippedText ? strippedText.slice(0, 180) : `HTTP ${res.status}`;
    throw new Error(`${fallbackErrorMessage}: ${snippet}`);
  }

  if (!res.ok) {
    const msg =
      typeof parsed === 'object' && typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `${fallbackErrorMessage} (HTTP ${res.status})`;
    throw new Error(msg);
  }

  return parsed;
}
