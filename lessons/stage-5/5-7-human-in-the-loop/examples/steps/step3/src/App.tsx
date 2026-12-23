// 审核台的外壳：队列、当前这一项、任务事件。这个文件是现成的，练习里不用改。
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { Clock } from './clock.ts';
import { idOf, nameOf, type Review, type ReviewAgent } from './contracts.ts';
import { ReviewPanel } from './ReviewPanel.tsx';
import { statusLabels } from './ReviewResult.tsx';
import { readReviews, sortQueue } from './review.ts';
import { useDecisions } from './useDecisions.ts';
import { useEvents, useRecheck } from './useEvents.ts';
import './styles.css';

export type AppProps = {
  agent: ReviewAgent;
  clock: Clock;
  /** 演示页放在下方的按钮 */
  extra?: (review: Review) => ReactNode;
};

/** 地址栏里 # 后面的内容 */
const anchorOf = (review: Review) => encodeURIComponent(idOf(review.key));

// region app
export function App({ agent, clock, extra }: AppProps): ReactElement {
  const { events, refresh } = useEvents(agent);
  const reviews = useMemo(
    () => sortQueue(agent.runIds.flatMap((runId) => readReviews(runId, events ?? []))),
    [agent, events],
  );
  const { entryOf, editDraft, decide } = useDecisions(agent, reviews, refresh);
  // 正在看哪一项放在地址栏里，刷新之后还是这一项
  const [selected, setSelected] = useState(() => location.hash.slice(1));
  const title = useRef<HTMLHeadingElement>(null);

  // 没有手动选过时看队首；打开之后队列重新排序，正在看的这一项不能换
  const current = reviews.find((review) => anchorOf(review) === selected) ?? reviews[0];
  if (current && selected !== anchorOf(current)) setSelected(anchorOf(current));
  const waiting = reviews.filter((review) => review.status === 'waiting_approval');
  // 队列已经按期限排好，第一项的期限就是最近的
  useRecheck(refresh, clock, waiting[0]?.expiresAtMs ?? null);
  const next = waiting.find((review) => review !== current);

  useEffect(() => {
    if (selected) history.replaceState(null, '', `#${selected}`);
  }, [selected]);

  function openNext(review: Review) {
    // 先让标题换成下一项的名字，再把焦点交过去，读屏读到的才是新标题
    flushSync(() => setSelected(anchorOf(review)));
    title.current?.focus();
  }
  // endregion app

  // region app-view
  return (
    <div className="workbench">
      <header className="masthead">
        <h1>Agent 审核台</h1>
        <p role="status">{events ? `还有 ${waiting.length} 项待确认` : '正在读取任务'}</p>
      </header>
      <div className="layout">
        <nav aria-label="审核队列" className="queue">
          <ul>
            {reviews.map((review) => (
              <li key={idOf(review.key)}>
                <button
                  type="button"
                  aria-current={review === current ? 'true' : undefined}
                  onClick={() => setSelected(anchorOf(review))}
                >
                  <strong>{nameOf(review)}</strong>
                  <small>{statusLabels[review.status]}</small>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {current && (
          <main>
            <section className="card" aria-labelledby="review-title">
              <h2 id="review-title" ref={title} tabIndex={-1}>
                {nameOf(current)}
              </h2>
              <ReviewPanel
                key={idOf(current.key)}
                review={current}
                clock={clock}
                {...entryOf(current)}
                onDraft={(draft) => editDraft(current, draft)}
                onDecide={(decision) => void decide(current, decision)}
              />
              {current.status !== 'waiting_approval' && next && (
                <button type="button" onClick={() => openNext(next)}>
                  处理下一项（还有 {waiting.length} 项）
                </button>
              )}
              {extra?.(current)}
            </section>
            <section className="card" aria-labelledby="events-title">
              <h2 id="events-title">任务事件</h2>
              <ol className="event-list">
                {events
                  ?.filter((event) => event.run_id === current.key.run_id)
                  .map((event) => (
                    <li key={event.seq}>
                      <span className="event-seq">{event.seq}</span>
                      <code>{event.type}</code>
                    </li>
                  ))}
              </ol>
            </section>
          </main>
        )}
      </div>
    </div>
  );
}
// endregion app-view
