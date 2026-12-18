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

export function relay(
  method: string,
  request: URL,
  policyOrigin: string,
  send: typeof fetch = fetch,
): Promise<Response> {
  if (!route(method, request)) {
    return Promise.resolve(Response.json({ code: 'ROUTE_NOT_FOUND' }, { status: 404 }));
  }

  void policyOrigin;
  void send;
  return Promise.resolve(Response.json({ code: 'RELAY_NOT_IMPLEMENTED' }, { status: 501 }));
}
