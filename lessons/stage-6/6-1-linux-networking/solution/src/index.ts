type Layer = 'process' | 'listener' | 'dns' | 'tcp' | 'http' | 'policy';
type Endpoint = { address: string; port: number };

// #region observation
export type Observation = {
  processRunning: boolean;
  target: Endpoint;
  listener: Endpoint | null;
  dns: readonly string[] | 'nxdomain' | null;
  tcp: 'connected' | 'refused' | 'timeout' | null;
  http: { status: number; body: unknown } | null;
};

export type Finding = { status: 'blocked' | 'unobserved'; layer: Layer } | { status: 'ready' };
// #endregion observation

// #region inspect-host
export function inspectHost(evidence: Observation): Finding | null {
  if (!evidence.processRunning) {
    return { status: 'blocked', layer: 'process' };
  }
  if (
    evidence.listener === null ||
    evidence.listener.address !== evidence.target.address ||
    evidence.listener.port !== evidence.target.port
  ) {
    return { status: 'blocked', layer: 'listener' };
  }
  return null;
}
// #endregion inspect-host

// #region inspect-connection
export function inspectConnection(evidence: Observation): Finding | null {
  if (evidence.dns === null) {
    return { status: 'unobserved', layer: 'dns' };
  }
  if (evidence.dns === 'nxdomain' || !evidence.dns.includes(evidence.target.address)) {
    return { status: 'blocked', layer: 'dns' };
  }
  if (evidence.tcp === null) {
    return { status: 'unobserved', layer: 'tcp' };
  }
  if (evidence.tcp !== 'connected') {
    return { status: 'blocked', layer: 'tcp' };
  }
  return null;
}
// #endregion inspect-connection

// #region inspect-response
export function inspectResponse(http: Observation['http']): Finding {
  if (http === null) {
    return { status: 'unobserved', layer: 'http' };
  }
  if (http.status !== 200) {
    return { status: 'blocked', layer: 'http' };
  }
  const { body } = http;
  if (
    typeof body !== 'object' ||
    body === null ||
    !('libraryId' in body) ||
    body.libraryId !== 'travel' ||
    !('documentId' in body) ||
    body.documentId !== 'expense-policy' ||
    !('version' in body) ||
    body.version !== 2 ||
    !('nightlyLimitCny' in body) ||
    body.nightlyLimitCny !== 650
  ) {
    return { status: 'blocked', layer: 'policy' };
  }
  return { status: 'ready' };
}
// #endregion inspect-response

// #region diagnose
export function diagnose(evidence: Observation): Finding {
  return inspectHost(evidence) ?? inspectConnection(evidence) ?? inspectResponse(evidence.http);
}
// #endregion diagnose
