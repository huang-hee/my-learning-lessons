import { createContext, useContext, useId, useReducer, useRef } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';

// 标签自己登记到一张表里，方向键只移动焦点，按空格、回车或点击才切换内容
interface TabsState {
  baseId: string;
  selected: string;
  nodes: RefObject<Map<string, HTMLButtonElement>>;
  select: (value: string) => void;
}

const TabsContext = createContext<TabsState>(null!);

interface TabsProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  children: ReactNode;
}

export function Tabs({ value, defaultValue, onValueChange, children }: TabsProps): ReactElement {
  const baseId = useId();
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const [inner, setInner] = useReducer((_: string, next: string) => next, defaultValue ?? '');
  const controlled = value !== undefined;
  const select = (next: string) => {
    if (!controlled) setInner(next);
    onValueChange?.(next);
  };
  return (
    <TabsContext.Provider value={{ baseId, selected: controlled ? value : inner, nodes, select }}>
      {children}
    </TabsContext.Provider>
  );
}

export function TabList({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="tab-list" role="tablist" aria-label={label}>
      {children}
    </div>
  );
}

interface TabProps {
  value: string;
  children: ReactNode;
}

export function Tab({ value, children }: TabProps): ReactElement {
  const { baseId, selected, nodes, select } = useContext(TabsContext);
  return (
    <button
      type="button"
      role="tab"
      id={`${baseId}t${value}`}
      aria-controls={`${baseId}p${value}`}
      aria-selected={selected === value}
      tabIndex={selected === value ? undefined : -1}
      ref={(node) => {
        const map = nodes.current;
        if (node) map.set(value, node);
        return () => void map.delete(value);
      }}
      onClick={() => {
        if (selected !== value) select(value);
      }}
      onKeyDown={(event) => {
        const order = [...nodes.current.values()].sort((left, right) =>
          left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
        );
        const at = order.indexOf(event.currentTarget);
        let next = -1;
        if (event.key === 'ArrowRight') next = at === order.length - 1 ? 0 : at + 1;
        else if (event.key === 'ArrowLeft') next = at === 0 ? order.length - 1 : at - 1;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = order.length - 1;
        if (next < 0) return;
        event.preventDefault();
        order[next]?.focus();
      }}
    >
      {children}
    </button>
  );
}

export function TabPanel({ value, children }: TabProps): ReactElement {
  const { baseId, selected } = useContext(TabsContext);
  return (
    <div
      role="tabpanel"
      className="tab-panel"
      id={`${baseId}p${value}`}
      aria-labelledby={`${baseId}t${value}`}
      style={{ display: selected === value ? undefined : 'none' }}
    >
      {children}
    </div>
  );
}
