import { useEffect, useState } from 'react';
import { useDebouncedValue } from './useDebouncedValue.ts';
import { useEventListener } from './useEventListener.ts';
import { useInterval } from './useInterval.ts';
import { useLatestRequest } from './useLatestRequest.ts';

const TOOLS = ['search_web', 'read_file', 'write_file', 'run_shell', 'send_email', 'list_files'];

/** 模拟搜索接口：关键词越短越慢，连续输入时先发的请求会后返回 */
function searchTools(query: string, signal: AbortSignal): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => resolve(TOOLS.filter((tool) => tool.includes(query))),
      query.length <= 1 ? 1500 : 300,
    );
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    });
  });
}

export function App() {
  return (
    <main className="page">
      <header>
        <h1>Hooks 的闭包与依赖</h1>
        <p className="page__hint">四个 Hook 各有一块演示，照着每块下面的说明操作。</p>
      </header>
      <IntervalDemo />
      <ListenerDemo />
      <DebounceDemo />
      <SearchDemo />
    </main>
  );
}

function IntervalDemo() {
  const [count, setCount] = useState(0);
  const [delay, setDelay] = useState(1000);
  const [busy, setBusy] = useState(false);
  const [, setNoise] = useState(0);
  // 勾选「每 300 毫秒重新渲染一次」后，每 300 毫秒让这一块重新渲染一次
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNoise((value) => value + 1), 300);
    return () => clearInterval(id);
  }, [busy]);
  // 故意不用函数式更新：回调要是旧的，count 会停在 1
  useInterval(() => setCount(count + 1), delay);

  return (
    <section className="panel" aria-labelledby="interval-title">
      <h2 id="interval-title">useInterval</h2>
      <p className="panel__value">已经过了 {count} 个间隔</p>
      <div className="panel__toolbar">
        <label>
          <input
            type="checkbox"
            checked={busy}
            onChange={(event) => setBusy(event.target.checked)}
          />
          每 300 毫秒重新渲染一次
        </label>
        <label>
          间隔
          <select value={delay} onChange={(event) => setDelay(Number(event.target.value))}>
            <option value={1000}>1 秒</option>
            <option value={500}>0.5 秒</option>
          </select>
        </label>
      </div>
      <p className="page__hint">数字应该一直往上走；勾选「每 300 毫秒重新渲染一次」后也不能停。</p>
    </section>
  );
}

function ListenerDemo() {
  const [listening, setListening] = useState(true);
  const [prefix, setPrefix] = useState('A');
  const [keys, setKeys] = useState<string[]>([]);

  return (
    <section className="panel" aria-labelledby="listener-title">
      <h2 id="listener-title">useEventListener</h2>
      <div className="panel__toolbar">
        <label>
          <input
            type="checkbox"
            checked={listening}
            onChange={(event) => setListening(event.target.checked)}
          />
          挂载监听按键的组件
        </label>
        <button type="button" onClick={() => setPrefix(prefix === 'A' ? 'B' : 'A')}>
          前缀换成 {prefix === 'A' ? 'B' : 'A'}
        </button>
      </div>
      {listening && (
        <KeyLogger prefix={prefix} onKey={(key) => setKeys((list) => [...list, key].slice(-6))} />
      )}
      <p className="panel__value">收到的按键：{keys.join(' ') || '（还没有）'}</p>
      <p className="page__hint">
        在页面空白处按几个字母。点「前缀换成
        B」后，新的按键要带新前缀；取消勾选「挂载监听按键的组件」后，按键不应该再出现。
      </p>
    </section>
  );
}

function KeyLogger({ prefix, onKey }: { prefix: string; onKey: (key: string) => void }) {
  useEventListener(window, 'keydown', (event) => {
    if (event instanceof KeyboardEvent && event.key.length === 1) onKey(`${prefix}${event.key}`);
  });
  return <p className="page__hint">监听中（前缀 {prefix}）</p>;
}

function DebounceDemo() {
  const [text, setText] = useState('');
  const debounced = useDebouncedValue(text, 500);
  const [history, setHistory] = useState<string[]>([]);
  const [last, setLast] = useState(debounced);
  // 防抖后的值每变一次记一笔：在渲染时比较上一次的值，不用 effect
  if (debounced !== last) {
    setLast(debounced);
    setHistory((list) => [...list, debounced].slice(-5));
  }

  return (
    <section className="panel" aria-labelledby="debounce-title">
      <h2 id="debounce-title">useDebouncedValue</h2>
      <input
        aria-label="快速输入几个字"
        placeholder="快速输入几个字"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <p className="panel__value">防抖后的值：{debounced || '（空）'}</p>
      <p className="panel__value">变化记录：{history.map((item) => `「${item}」`).join(' ')}</p>
      <p className="page__hint">连续输入时，变化记录里只应该多出停下来那一刻的完整内容。</p>
    </section>
  );
}

function SearchDemo() {
  const [query, setQuery] = useState('');
  const { data, loading } = useLatestRequest(query, searchTools);

  return (
    <section className="panel" aria-labelledby="search-title">
      <h2 id="search-title">useLatestRequest</h2>
      <input
        aria-label="搜索工具"
        placeholder="先打一个 r，马上再打 e"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p className="panel__value">
        {loading ? '加载中，' : ''}结果：
        {data === undefined ? '（还没有）' : data.join('、') || '无'}
      </p>
      <p className="page__hint">
        一个字的关键词要 1.5 秒才返回，两个字以上只要 0.3
        秒。快速打出「re」，最后显示的应该是「re」的结果。
      </p>
    </section>
  );
}
