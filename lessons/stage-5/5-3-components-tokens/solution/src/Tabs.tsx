// #region tabs-context
import { createContext, use, useId, useState } from 'react';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';

interface TabsState {
  baseId: string;
  selected: string;
  select: (value: string) => void;
}

const TabsContext = createContext<TabsState | null>(null);

function useTabs(): TabsState {
  const state = use(TabsContext);
  if (!state) throw new Error('TabList、Tab、TabPanel 要放在 Tabs 里面');
  return state;
}

/** 值里可能有空格，而 aria-controls 用空格分隔多个 id，所以先编码 */
const idOf = (baseId: string, part: 'tab' | 'panel', value: string) =>
  `${baseId}-${part}-${encodeURIComponent(value)}`;
// #endregion tabs-context

// #region tabs-root
interface CommonProps {
  onValueChange?: (value: string) => void;
  children: ReactNode;
}

/** 传 value 由外部控制；传 defaultValue 就自己记住。两个都不传，就没有选中的标签，键盘进不来 */
type TabsProps = CommonProps &
  ({ value: string; defaultValue?: undefined } | { value?: undefined; defaultValue: string });

export function Tabs({ value, defaultValue, onValueChange, children }: TabsProps): ReactElement {
  const baseId = useId();
  const [inner, setInner] = useState(defaultValue ?? '');
  const selected = value ?? inner;

  function select(next: string) {
    if (next === selected) return;
    if (value === undefined) setInner(next);
    onValueChange?.(next);
  }

  return <TabsContext value={{ baseId, selected, select }}>{children}</TabsContext>;
}
// #endregion tabs-root

// #region tab-list
function moveInTabList(event: KeyboardEvent<HTMLElement>) {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
  const current = tabs.findIndex((tab) => tab === document.activeElement);
  const targets: Record<string, number> = {
    ArrowRight: (current + 1) % tabs.length,
    ArrowLeft: (current - 1 + tabs.length) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  const next = targets[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[next]?.focus();
}

export function TabList({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="tab-list" role="tablist" aria-label={label} onKeyDown={moveInTabList}>
      {children}
    </div>
  );
}
// #endregion tab-list

// #region tab-and-panel
interface TabProps {
  value: string;
  children: ReactNode;
}

export function Tab({ value, children }: TabProps): ReactElement {
  const { baseId, selected, select } = useTabs();
  const active = value === selected;
  return (
    <button
      type="button"
      role="tab"
      id={idOf(baseId, 'tab', value)}
      aria-selected={active}
      aria-controls={idOf(baseId, 'panel', value)}
      tabIndex={active ? 0 : -1}
      onFocus={() => select(value)}
      onClick={() => select(value)}
    >
      {children}
    </button>
  );
}

export function TabPanel({ value, children }: TabProps): ReactElement {
  const { baseId, selected } = useTabs();
  return (
    <div
      className="tab-panel"
      role="tabpanel"
      id={idOf(baseId, 'panel', value)}
      aria-labelledby={idOf(baseId, 'tab', value)}
      hidden={value !== selected}
      tabIndex={0}
    >
      {children}
    </div>
  );
}
// #endregion tab-and-panel
