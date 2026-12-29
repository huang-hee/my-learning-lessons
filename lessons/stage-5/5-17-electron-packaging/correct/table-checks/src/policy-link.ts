export interface PolicyRoute {
  kbId: string;
  docId: string;
  version: number;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** 用 URL 拆开，再拼回去，和原文一字不差才认 */
export function parsePolicyLink(raw: unknown): PolicyRoute | null {
  if (typeof raw !== 'string' || raw.length > 300 || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const [kbId = '', docId = ''] = url.pathname.slice(1).split('/');
  const version = Number(url.searchParams.get('version'));
  if (!NAME.test(kbId) || !NAME.test(docId)) return null;
  if (!Number.isInteger(version) || version < 1 || version > 1e6) return null;
  const canonical = `mll-workbench://policy/${kbId}/${docId}?version=${version}`;
  return raw === canonical ? { kbId, docId, version } : null;
}

export function createLinkInbox(open: (route: PolicyRoute) => void) {
  const waiting = new Set(['window', 'account']);
  let latest: PolicyRoute | undefined;
  const flush = () => {
    if (waiting.size > 0 || !latest) return;
    const route = latest;
    latest = undefined;
    open(route);
  };
  return {
    accept(raw: unknown): boolean {
      const route = parsePolicyLink(raw);
      if (route) latest = route;
      flush();
      return route !== null;
    },
    setReady(part: 'window' | 'account', value: boolean) {
      if (value) waiting.delete(part);
      else waiting.add(part);
      flush();
    },
  };
}
