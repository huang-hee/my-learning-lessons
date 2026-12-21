export function readAdmissionToken(
  location: Pick<Location, 'hash' | 'pathname' | 'search'>,
  history: Pick<History, 'replaceState' | 'state'>,
): string {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.has('token')) return '';
  const token = fragment.get('token')?.trim() ?? '';
  fragment.delete('token');
  const remaining = fragment.size === 0 ? '' : `#${fragment.toString()}`;
  history.replaceState(history.state, '', `${location.pathname}${location.search}${remaining}`);
  return token;
}
