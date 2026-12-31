export const FETCH_TIMEOUT_MS = 10_000;

/**
 * fetch with a deadline and a safe error log (never logs tokens in URLs). Callers keep
 * their own error handling; the thrown error is the original Abort/network error.
 */
export async function fetchWithTimeout(url, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  try {
    return await fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    let host = "fetch";
    try {
      host = new URL(String(url)).host;
    } catch {
      // keep generic label
    }
    console.error(
      `[http] ${host} ${error?.name === "TimeoutError" ? "timeout" : "failed"}: ` +
        `${error?.name ?? "Error"}${error?.message ? ` ${error.message}` : ""}`,
    );
    throw error;
  }
}
