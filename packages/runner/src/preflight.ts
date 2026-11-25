export interface PreflightResult {
  ok: boolean;
  error?: string;
}

/**
 * One request to the app before Playwright starts. Any answer, even a 404 or a 500, means the dev
 * server is there; only a connection failure or a timeout means it is not. Without this, every flow
 * would wait for its own timeout and fail with an error that doesn't say what is wrong.
 */
export async function preflight(baseUrl: string, timeoutMs = 3000): Promise<PreflightResult> {
  try {
    await fetch(baseUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: true };
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    const code = err.cause?.code;
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    return {
      ok: false,
      error: timedOut
        ? `no answer from ${baseUrl} within ${timeoutMs / 1000} seconds`
        : `${baseUrl} did not answer${code ? ` (${code})` : `: ${err.message}`}`,
    };
  }
}
