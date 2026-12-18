const warmupMs = 6000;

const policy = {
  library: 'travel',
  documentId: 'expense-policy',
  policyVersion: 2,
  hotelLimitCnyPerNight: 650,
};

export function respond(path, { release, pod, elapsedMs }) {
  const ready = release !== 'bad' && elapsedMs >= warmupMs;
  if (path === '/healthz') return { status: 200, body: { alive: true } };
  if (path === '/readyz') return { status: ready ? 200 : 503, body: { ready } };
  if (path === '/policy') {
    return ready
      ? { status: 200, body: { release, pod, ...policy } }
      : { status: 503, body: { release, pod, error: 'not-ready' } };
  }
  return { status: 404, body: { error: 'not-found' } };
}
