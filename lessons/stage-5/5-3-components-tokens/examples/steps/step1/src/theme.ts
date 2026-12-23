import { useState, useSyncExternalStore } from 'react';

// #region system-theme
const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

function subscribe(onChange: () => void) {
  const query = systemDark();
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** 用户没选过就跟随系统，选过就以他选的为准 */
export function useTheme(): { dark: boolean; toggle: () => void } {
  const system = useSyncExternalStore(subscribe, () => systemDark().matches);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const dark = chosen ?? system;
  return { dark, toggle: () => setChosen(!dark) };
}
// #endregion system-theme
