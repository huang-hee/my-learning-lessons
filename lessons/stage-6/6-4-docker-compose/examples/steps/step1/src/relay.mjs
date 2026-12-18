/**
 * @param {string | undefined} upstream
 * @param {string} path
 * @param {import('node:http').ServerResponse} response
 * @param {(response: import('node:http').ServerResponse, status: number, body: unknown) => void} send
 */
export async function relay(upstream, path, response, send) {
  try {
    const upstreamResponse = await fetch(new URL(path, upstream), {
      signal: AbortSignal.timeout(1000),
    });
    if (!upstreamResponse.ok) {
      await upstreamResponse.body?.cancel();
      return send(response, 502, { reason: 'upstream_error' });
    }
    const body = await upstreamResponse.json();
    send(response, upstreamResponse.status, body);
  } catch {
    send(response, 502, { reason: 'upstream_error' });
  }
}
