import { useSyncExternalStore } from 'react';

const query = window.matchMedia('(prefers-color-scheme: dark)');

function subscribe(notify: () => void) {
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches);
}
