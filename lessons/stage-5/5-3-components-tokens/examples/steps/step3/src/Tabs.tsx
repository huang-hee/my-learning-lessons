import { createContext, use } from 'react';
import type { ReactElement, ReactNode } from 'react';

interface TabsState {
  selected: string;
  select: (value: string) => void;
}

const TabsContext = createContext<TabsState | null>(null);

function useTabs(): TabsState {
  const state = use(TabsContext);
  if (!state) throw new Error('TabList、Tab、TabPanel 要放在 Tabs 里面');
  return state;
}

interface CommonProps {
  onValueChange?: (value: string) => void;
  children: ReactNode;
}

/** 传 value 由外部控制；传 defaultValue 就自己记住。两个都不传，就没有选中的标签，键盘进不来 */
type TabsProps = CommonProps &
  ({ value: string; defaultValue?: undefined } | { value?: undefined; defaultValue: string });

export function Tabs({ value, defaultValue, onValueChange, children }: TabsProps): ReactElement {
  const selected = value ?? defaultValue ?? '';
  return (
    <TabsContext value={{ selected, select: (next) => onValueChange?.(next) }}>
      {children}
    </TabsContext>
  );
}

export function TabList({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="tab-list" title={label}>
      {children}
    </div>
  );
}

interface TabProps {
  value: string;
  children: ReactNode;
}

export function Tab({ value, children }: TabProps): ReactElement {
  const { select } = useTabs();
  return (
    <button type="button" onClick={() => select(value)}>
      {children}
    </button>
  );
}

export function TabPanel({ value, children }: TabProps): ReactElement | null {
  const { selected } = useTabs();
  return value === selected ? <div className="tab-panel">{children}</div> : null;
}
