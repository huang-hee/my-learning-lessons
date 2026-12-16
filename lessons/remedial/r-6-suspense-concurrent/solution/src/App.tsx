import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { DebouncedSearch, DEBOUNCE_MS } from './demo/DebouncedSearch.tsx';
import { clearDemoSuggestions } from './demo/demoSuggestions.ts';
import { DirectSearch } from './demo/DirectSearch.tsx';
import { subscribeProbe } from './probe.ts';
import { SearchPage } from './SearchPage.tsx';
import { ItemCostContext } from './SuggestionList.tsx';

const MODES = [
  { id: 'direct', label: '直接用输入值', Page: DirectSearch },
  { id: 'debounce', label: `防抖 ${DEBOUNCE_MS} 毫秒`, Page: DebouncedSearch },
  { id: 'deferred', label: '延后值（SearchPage）', Page: SearchPage },
] as const;

type ModeId = (typeof MODES)[number]['id'];

const COSTS = [0, 0.5, 1, 2];

const HINT =
  '先选一种写法，快速输入 concurrent，看列表会不会闪回「正在加载」；等结果出来后连按退格删掉它，' +
  '这时每个前缀的建议都已经缓存，看输入框跟不跟手。每条建议故意渲染得很慢，耗时可以调。';

interface Stats {
  lastLag: number | null;
  maxLag: number;
  keys: number;
  listCommits: number;
  flashes: number;
  requests: number;
}

function formatMs(ms: number | null): string {
  return ms === null ? '—' : `${Math.round(ms)} 毫秒`;
}

/** 统计面板要写的几处文字，按 data-stat 找到对应的元素 */
function renderStats(panel: HTMLElement, stats: Stats): void {
  const texts: Record<string, string> = {
    lag: formatMs(stats.lastLag),
    maxLag: `最长 ${formatMs(stats.keys === 0 ? null : stats.maxLag)}`,
    commits: `${stats.listCommits} / ${stats.keys}`,
    flashes: `${stats.flashes} 次`,
    requests: `${stats.requests} 次`,
  };
  for (const [key, text] of Object.entries(texts)) {
    const element = panel.querySelector(`[data-stat="${key}"]`);
    if (element && element.textContent !== text) element.textContent = text;
  }
}

/**
 * 统计面板：收集 probe 通知、请求记录和占位出现的次数，每 200 毫秒直接改一次 DOM 上的文字。
 * 不用 state 刷新：每次 setState 都是一次比后台渲染优先级更高的更新，会打断正在后台渲染的慢列表，
 * 刷新得比列表渲染还勤时，列表就一直渲染不完。
 */
function StatsPanel({
  resultsRef,
  mode,
}: {
  resultsRef: RefObject<HTMLDivElement | null>;
  mode: ModeId;
}): ReactElement {
  const panelRef = useRef<HTMLDListElement>(null);

  useEffect(() => {
    const stats: Stats = {
      lastLag: null,
      maxLag: 0,
      keys: 0,
      listCommits: 0,
      flashes: 0,
      requests: 0,
    };
    let listShown = false;

    const unsubscribe = subscribeProbe((event) => {
      if (event.type === 'input' && event.keyTime !== null) {
        const lag = performance.now() - event.keyTime;
        stats.keys += 1;
        stats.lastLag = lag;
        stats.maxLag = Math.max(stats.maxLag, lag);
      } else if (event.type === 'list') {
        listShown = true;
        stats.listCommits += 1;
      }
    });

    // 已经显示过结果之后，加载占位又出现一次，就是「闪回占位」
    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (listShown && node instanceof HTMLElement && node.matches('.suggestions-fallback')) {
            stats.flashes += 1;
          }
        }
      }
    });
    if (resultsRef.current) {
      mutations.observe(resultsRef.current, { childList: true, subtree: true });
    }

    const requests = new PerformanceObserver((list) => {
      stats.requests += list
        .getEntries()
        .filter((entry) => entry.name.includes('/api/suggestions')).length;
    });
    requests.observe({ type: 'resource' });

    if (panelRef.current) renderStats(panelRef.current, stats);
    const timer = setInterval(() => {
      if (panelRef.current) renderStats(panelRef.current, stats);
    }, 200);
    return () => {
      unsubscribe();
      mutations.disconnect();
      requests.disconnect();
      clearInterval(timer);
    };
  }, [resultsRef, mode]);

  return (
    <dl className="demo__stats" aria-label="统计" ref={panelRef}>
      <div>
        <dt>按键到输入框更新</dt>
        <dd>
          <span data-stat="lag">—</span>
          <small data-stat="maxLag">最长 —</small>
        </dd>
      </div>
      <div>
        <dt>列表提交 / 按键</dt>
        <dd data-stat="commits">0 / 0</dd>
      </div>
      <div>
        <dt>闪回占位</dt>
        <dd data-stat="flashes">0 次</dd>
      </div>
      <div>
        <dt>请求</dt>
        <dd data-stat="requests">0 次</dd>
      </div>
    </dl>
  );
}

export function App(): ReactElement {
  const [mode, setMode] = useState<ModeId>('deferred');
  const [cost, setCost] = useState(1);
  const resultsRef = useRef<HTMLDivElement>(null);
  const { Page } = MODES.find((item) => item.id === mode)!;

  return (
    <main className="demo">
      <header className="demo__header">
        <h1>不卡输入的搜索框</h1>
        <p className="demo__hint">{HINT}</p>
      </header>

      <div className="demo__controls">
        <fieldset className="demo__modes">
          <legend>列表用哪个值</legend>
          {MODES.map((item) => (
            <label key={item.id} className="demo__mode">
              <input
                type="radio"
                name="mode"
                value={item.id}
                checked={mode === item.id}
                onChange={() => {
                  clearDemoSuggestions();
                  setMode(item.id);
                }}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <label className="demo__cost">
          每条建议渲染耗时
          <select value={cost} onChange={(event) => setCost(Number(event.target.value))}>
            {COSTS.map((value) => (
              <option key={value} value={value}>
                {value} 毫秒
              </option>
            ))}
          </select>
        </label>
      </div>

      <StatsPanel resultsRef={resultsRef} mode={mode} />

      <div ref={resultsRef}>
        <ItemCostContext value={cost}>
          <Page key={mode} />
        </ItemCostContext>
      </div>
    </main>
  );
}
