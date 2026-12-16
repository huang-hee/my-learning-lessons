import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { createMessages, STREAMING_REPLY, type Message } from './messages.ts';
import { VirtualList } from './VirtualList.tsx';

type Mode = 'virtual' | 'plain' | 'content-visibility';

const MODES: { value: Mode; label: string }[] = [
  { value: 'virtual', label: '虚拟列表' },
  { value: 'plain', label: '全部渲染' },
  { value: 'content-visibility', label: '全部渲染 + content-visibility' },
];

const MessageBubble = memo(function MessageBubble({ message }: { message: Message }) {
  return (
    <article className={`message message--${message.role}`}>
      <span className="message__role">{message.role === 'user' ? '你' : '助手'}</span>
      <p className="message__text">{message.text || '…'}</p>
    </article>
  );
});

export function App() {
  const [mode, setMode] = useState<Mode>('virtual');
  const [size, setSize] = useState(10_000);
  const [messages, setMessages] = useState(() => createMessages(10_000));
  const [streaming, setStreaming] = useState(false);
  const [mountMs, setMountMs] = useState<number | null>(null);
  /** 每次重新加载列表加一，用来重新计时 */
  const [generation, setGeneration] = useState(0);
  const [scrollResult, setScrollResult] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // 第一次渲染从页面开始加载算起
  const switchedAtRef = useRef(0);

  // 切换方式或条数后，量一次从切换到画出来的时间：等下一帧画完，再等一个任务
  useEffect(() => {
    requestAnimationFrame(() => {
      setTimeout(() => setMountMs(performance.now() - switchedAtRef.current), 0);
    });
  }, [generation]);

  // 模拟模型逐字生成：每 30 毫秒给最后一条消息多加几个字
  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(() => {
      setMessages((current) => {
        const last = current.at(-1)!;
        const text = STREAMING_REPLY.slice(0, last.text.length + 4);
        if (text.length === last.text.length) return current;
        return [...current.slice(0, -1), { ...last, text }];
      });
    }, 30);
    return () => clearInterval(timer);
  }, [streaming]);

  function reload(nextMode: Mode, nextSize: number) {
    switchedAtRef.current = performance.now();
    setMountMs(null);
    setGeneration((value) => value + 1);
    setScrollResult(null);
    setStreaming(false);
    setMode(nextMode);
    setSize(nextSize);
    setMessages(createMessages(nextSize));
  }

  function startStreaming() {
    setMessages((current) => [
      ...current,
      { id: `m${current.length}`, role: 'user', text: `#${current.length + 1} 再讲一遍` },
      { id: `m${current.length + 1}`, role: 'assistant', text: '' },
    ]);
    setStreaming(true);
  }

  function append() {
    setMessages((current) => [
      ...current,
      { id: `m${current.length}`, role: 'user', text: `#${current.length + 1} 新的一条消息` },
    ]);
  }

  /** 从当前位置往上匀速滚 3 秒，记下帧数和最长的一帧 */
  function runScrollTest() {
    const scroller = stageRef.current?.querySelector<HTMLElement>('[role="list"]');
    if (!scroller) return;
    setScrollResult('滚动中…');
    const started = performance.now();
    let last = started;
    let frames = 0;
    let longest = 0;
    function step(now: number) {
      frames += 1;
      longest = Math.max(longest, now - last);
      last = now;
      scroller!.scrollTop -= 60;
      if (now - started < 3000) requestAnimationFrame(step);
      else {
        const fps = (frames / (now - started)) * 1000;
        setScrollResult(`平均 ${fps.toFixed(0)} 帧/秒，最长一帧 ${longest.toFixed(0)} 毫秒`);
      }
    }
    requestAnimationFrame(step);
  }

  return (
    <main className="demo">
      <header className="demo__header">
        <h1>长会话性能</h1>
        <p className="demo__hint">
          切换渲染方式和条数，对比 DOM
          节点数、首次渲染耗时和滚动帧率。数字取决于机器，只比较同一台机器上的结果。
        </p>
        <div className="demo__controls">
          <label>
            渲染方式
            <select value={mode} onChange={(event) => reload(event.target.value as Mode, size)}>
              {MODES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            条数
            <select value={size} onChange={(event) => reload(mode, Number(event.target.value))}>
              <option value={1000}>1000</option>
              <option value={10000}>10000</option>
            </select>
          </label>
          <button type="button" onClick={startStreaming} disabled={streaming}>
            开始生成
          </button>
          <button type="button" className="demo__secondary" onClick={() => setStreaming(false)}>
            停止
          </button>
          <button type="button" className="demo__secondary" onClick={append}>
            追加一条
          </button>
          <button type="button" className="demo__secondary" onClick={runScrollTest}>
            滚动测试
          </button>
        </div>
        <Stats stageRef={stageRef} mountMs={mountMs} scrollResult={scrollResult} />
      </header>

      <div ref={stageRef} className="demo__stage">
        {mode === 'virtual' ? (
          <VirtualList
            key={size}
            count={messages.length}
            getKey={(index) => messages[index]!.id}
            estimateHeight={80}
            renderItem={(index) => <MessageBubble message={messages[index]!} />}
            className="chat-list"
            label="对话记录"
          />
        ) : (
          <PlainList
            key={`${mode}-${size}`}
            messages={messages}
            contentVisibility={mode === 'content-visibility'}
          />
        )}
      </div>
    </main>
  );
}

/** 对照组：每条消息都渲染出来。打开时滚到底，新内容到来时不跟随 */
function PlainList({
  messages,
  contentVisibility,
}: {
  messages: Message[];
  contentVisibility: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, []);
  return (
    <div ref={ref} className="chat-list" role="list" aria-label="对话记录" tabIndex={0}>
      {messages.map((message) => (
        <div key={message.id} role="listitem" className={contentVisibility ? 'row row--cv' : 'row'}>
          <MessageBubble message={message} />
        </div>
      ))}
    </div>
  );
}

/** 每秒数一次帧数，顺便数一下列表里的 DOM 节点 */
function Stats({
  stageRef,
  mountMs,
  scrollResult,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  mountMs: number | null;
  scrollResult: string | null;
}) {
  const [fps, setFps] = useState(0);
  const [nodes, setNodes] = useState(0);
  useEffect(() => {
    let frames = 0;
    let handle = requestAnimationFrame(function count() {
      frames += 1;
      handle = requestAnimationFrame(count);
    });
    const timer = setInterval(() => {
      setFps(frames);
      frames = 0;
      setNodes(stageRef.current?.querySelectorAll('*').length ?? 0);
    }, 1000);
    return () => {
      cancelAnimationFrame(handle);
      clearInterval(timer);
    };
  }, [stageRef]);
  return (
    <p className="demo__stats" aria-live="off">
      DOM 节点 <strong>{nodes}</strong> · 帧率 <strong>{fps}</strong> 帧/秒 · 首次渲染{' '}
      <strong>{mountMs === null ? '…' : `${mountMs.toFixed(0)} 毫秒`}</strong>
      {scrollResult && (
        <>
          {' '}
          · 滚动测试 <strong>{scrollResult}</strong>
        </>
      )}
    </p>
  );
}
