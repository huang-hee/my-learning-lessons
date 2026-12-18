// #region recovery
/**
 * @param {string | undefined} upstream
 * @param {string} path
 * @param {import('node:http').ServerResponse} response
 * @param {(response: import('node:http').ServerResponse, status: number, body: unknown) => void} send
 */
export async function relay(upstream, path, response, send) {
  try {
    const result = await fetch(new URL(path, upstream), {
      signal: AbortSignal.timeout(1000),
    });
    if (result.status === 503) {
      await result.body?.cancel();
      return send(response, 503, { reason: 'policy_unavailable' });
    }
    if (!result.ok) {
      await result.body?.cancel();
      return send(response, 502, { reason: 'upstream_error' });
    }
    const body = await result.json();
    send(response, result.status, body);
  } catch {
    send(response, 503, { reason: 'policy_unavailable' });
  }
}
// #endregion recovery
