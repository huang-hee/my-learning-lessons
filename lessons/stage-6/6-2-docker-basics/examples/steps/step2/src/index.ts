export function route(method: string, request: URL): string | undefined {
  if (method === 'GET' && request.pathname === '/evidence') return '/policies';
  if ((method === 'GET' || method === 'POST') && request.pathname === '/reviews') {
    return '/reviews';
  }
  return undefined;
}

export function upstreamUnavailable(): Response {
  return Response.json({ code: 'POLICY_UNAVAILABLE' }, { status: 502 });
}

export async function relay(
  method: string,
  request: URL,
  policyOrigin: string,
  send: typeof fetch = fetch,
): Promise<Response> {
  const path = route(method, request);
  if (!path) return Response.json({ code: 'ROUTE_NOT_FOUND' }, { status: 404 });

  const upstream = new URL(path, policyOrigin);
  upstream.search = request.search;

  try {
    const response = await send(upstream, {
      method,
      signal: AbortSignal.timeout(2500),
    });
    if (![200, 201, 400, 404].includes(response.status)) return upstreamUnavailable();
    return Response.json(await response.json(), { status: response.status });
  } catch {
    return upstreamUnavailable();
  }
}
