import {
  Profiler,
  useEffect,
  useState,
  type ProfilerOnRenderCallback,
  type ReactNode,
} from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { DEMO_DOCUMENT } from './demo-document.ts';
import { StreamingMarkdown } from './StreamingMarkdown.tsx';

type Side = 'full' | 'incremental';

/** 两边各自的统计：块级元素被渲染的次数、React 渲染的累计耗时。不参与渲染，放在模块里 */
const stats: Record<Side, { blocks: number; ms: number }> = {
  full: { blocks: 0, ms: 0 },
  incremental: { blocks: 0, ms: 0 },
};

/** 每次渲染提交后加一：数的是段落、列表项、表格行、代码块被重新渲染了多少次 */
function useCountRender(side: Side) {
  useEffect(() => {
    stats[side].blocks += 1;
  });
}

interface CountedProps {
  tag: 'p' | 'li' | 'tr' | 'pre';
  className?: string | undefined;
  children?: ReactNode;
}

function countingComponents(side: Side): Components {
  function Counted({ tag: Tag, className, children }: CountedProps) {
    useCountRender(side);
    return <Tag className={className}>{children}</Tag>;
  }
  return {
    p: ({ children }) => <Counted tag="p">{children}</Counted>,
    li: ({ children, className }) => (
      <Counted tag="li" className={className}>
        {children}
      </Counted>
    ),
    tr: ({ children }) => <Counted tag="tr">{children}</Counted>,
    pre: ({ children }) => <Counted tag="pre">{children}</Counted>,
  };
}

// components 的引用必须保持不变，否则 StreamingMarkdown 里的每个块都会重新渲染
const fullComponents = countingComponents('full');
const incrementalComponents = countingComponents('incremental');
const plugins = [remarkGfm];

const onRender: ProfilerOnRenderCallback = (id, _phase, actualDuration) => {
  stats[id as Side].ms += actualDuration;
};

const SPEEDS = [
  { label: '慢放（每次 1 字）', chars: 1, interval: 120 },
  { label: '正常（每次 3 字）', chars: 3, interval: 30 },
  { label: '很快（每次 12 字）', chars: 12, interval: 30 },
];

export function App() {
  const [repeat, setRepeat] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [length, setLength] = useState(0);
  const [running, setRunning] = useState(false);
  const [shown, setShown] = useState(stats);

  const source = Array.from({ length: repeat }, () => DEMO_DOCUMENT).join('\n\n');
  const text = source.slice(0, length);
  const streaming = length < source.length;
  const playing = running && streaming;

  // 播放：每隔一段时间多给几个字，模拟模型一片一片地输出
  useEffect(() => {
    if (!playing) return;
    const { chars, interval } = SPEEDS[speed]!;
    const timer = setInterval(() => {
      setLength((current) => Math.min(current + chars, source.length));
    }, interval);
    return () => clearInterval(timer);
  }, [playing, speed, source.length]);

  // 统计数字每 200 毫秒刷新一次，不跟着每一片重新渲染
  useEffect(() => {
    const timer = setInterval(() => setShown(structuredClone(stats)), 200);
    return () => clearInterval(timer);
  }, []);

  function reset() {
    setRunning(false);
    setLength(0);
    for (const side of Object.values(stats)) Object.assign(side, { blocks: 0, ms: 0 });
    setShown(structuredClone(stats));
  }

  return (
    <main className="demo">
      <header className="demo__header">
        <h1>增量渲染 Markdown</h1>
        <p className="demo__hint">
          「整段重新渲染」一栏每来一片就把整段文字重新解析、重新渲染；「增量渲染」一栏用
          StreamingMarkdown，已完成的块只渲染一次，正在生成的尾部先补全语法再渲染。用慢放看半截语法，用加长文档看渲染次数的差距。
        </p>
        <div className="demo__controls">
          <button type="button" onClick={() => setRunning(!playing)} disabled={!streaming}>
            {playing ? '暂停' : length === 0 ? '开始' : '继续'}
          </button>
          <button type="button" className="demo__secondary" onClick={reset}>
            重置
          </button>
          <label>
            速度
            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
              {SPEEDS.map((item, index) => (
                <option key={item.label} value={index}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            文档长度
            <select
              value={repeat}
              onChange={(event) => {
                reset();
                setRepeat(Number(event.target.value));
              }}
            >
              <option value={1}>1 倍（约 1000 字）</option>
              <option value={5}>5 倍</option>
              <option value={20}>20 倍</option>
            </select>
          </label>
          <span className="demo__progress">
            {length} / {source.length} 字
          </span>
        </div>
      </header>

      <div className="demo__columns">
        <section className="demo__column" aria-labelledby="full-title">
          <h2 id="full-title">整段重新渲染</h2>
          <Stats blocks={shown.full.blocks} ms={shown.full.ms} />
          <div className="markdown">
            <Profiler id="full" onRender={onRender}>
              <Markdown remarkPlugins={plugins} components={fullComponents}>
                {text}
              </Markdown>
            </Profiler>
          </div>
        </section>
        <section className="demo__column" aria-labelledby="incremental-title">
          <h2 id="incremental-title">增量渲染</h2>
          <Stats blocks={shown.incremental.blocks} ms={shown.incremental.ms} />
          <div className="markdown">
            <Profiler id="incremental" onRender={onRender}>
              <StreamingMarkdown
                text={text}
                streaming={streaming}
                components={incrementalComponents}
              />
            </Profiler>
          </div>
        </section>
      </div>
    </main>
  );
}

function Stats({ blocks, ms }: { blocks: number; ms: number }) {
  return (
    <p className="demo__stats">
      块渲染 <strong>{blocks}</strong> 次 · React 渲染累计 <strong>{ms.toFixed(0)}</strong> 毫秒
    </p>
  );
}
