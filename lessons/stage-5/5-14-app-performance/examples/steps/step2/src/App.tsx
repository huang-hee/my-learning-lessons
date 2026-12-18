import { useEffect, useRef, useState } from 'react';
import { AuditPanel } from './AuditPanel.tsx';
import { auditFeed } from './auditFeed.ts';
import { ROW_HEIGHT, visibleRows } from './visibleRows.ts';
import './styles.css';

const SESSION_COUNT = 12_000;
const cities = ['杭州', '成都', '上海', '广州'];
const stages = ['核对完毕', '待人工确认', '已归档'];
const sessions = Array.from({ length: SESSION_COUNT }, (_, index) => ({
  id: `TR-${String(index + 1).padStart(5, '0')}`,
  city: cities[index % cities.length],
  stage: stages[index % stages.length],
}));

export function App() {
  const [open, setOpen] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(364);
  const [published, setPublished] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const { start, end } = visibleRows(sessions.length, scrollTop, height);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    let second: number | undefined;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => performance.mark('session-list-ready'));
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(first);
      if (second !== undefined) cancelAnimationFrame(second);
    };
  }, []);

  function closeAudit() {
    setOpen(false);
    toggle.current?.focus();
  }

  return (
    <main>
      <header>
        <p className="context">运营工作台 / 差旅</p>
        <div className="title-line">
          <h1>差旅制度核对</h1>
          <button
            ref={toggle}
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            data-open
          >
            {open ? '收起核对记录' : '打开核对记录'}
          </button>
        </div>
        <p className="policy">
          <strong>650 元</strong> / 晚 · 住宿上限 · travel / expense-policy v2
        </p>
      </header>

      {open && <AuditPanel close={closeAudit} />}
      <section className="card" aria-labelledby="sessions-title">
        <div className="card-heading">
          <h2 id="sessions-title">历史会话</h2>
          <span data-session-total={sessions.length}>
            {sessions.length.toLocaleString('zh-CN')} 条
          </span>
        </div>
        <div className="columns" aria-hidden="true">
          <span>会话编号</span>
          <span>差旅地点</span>
          <span>核对状态</span>
        </div>
        <div
          className="scroller"
          aria-label="历史会话滚动区"
          role="region"
          tabIndex={0}
          ref={scroller}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          data-scroller
        >
          <ol style={{ height: sessions.length * ROW_HEIGHT }}>
            {sessions.slice(start, end).map((session, offset) => (
              <li
                key={session.id}
                className="columns row"
                data-session={session.id}
                aria-posinset={start + offset + 1}
                aria-setsize={sessions.length}
                style={{ top: (start + offset) * ROW_HEIGHT, height: ROW_HEIGHT }}
              >
                <span>{session.id}</span>
                <span>{session.city}</span>
                <span>{session.stage}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="card diagnostic" aria-labelledby="diagnostic-title">
        <h2 id="diagnostic-title">本地诊断</h2>
        <p>
          DOM 会话行 <output data-rendered>{end - start}</output> · 更新分发{' '}
          <output data-deliveries>{published}</output>
        </p>
        <button
          type="button"
          className="secondary"
          data-publish
          onClick={() => {
            setPublished(auditFeed.publish());
          }}
        >
          发送一次模拟更新
        </button>
      </section>
    </main>
  );
}
