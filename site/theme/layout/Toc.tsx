import { usePage } from '@rspress/core/runtime';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons/Icon.tsx';
import { Drawer } from './Drawer.tsx';
import { scrollIntoContainer } from './scroll-into-container.ts';
import { pickActiveId, type TocHeader } from './toc-logic.ts';
import './toc.css';

export type { TocHeader };

/** 离页面底部这么近就算到底 */
const BOTTOM_TOLERANCE = 2;

/** 目录数据只随页面变化，memo 后作为 effect 依赖不会每次渲染都重新挂滚动监听 */
export function useTocHeaders(): TocHeader[] {
  const { page } = usePage();
  const toc = page.toc;
  return useMemo(
    () => (toc ?? []).filter((header) => header.depth === 2 || header.depth === 3),
    [toc],
  );
}

/**
 * 当前阅读位置。课文页只调用一次，结果同时给桌面目录和手机目录，滚动监听只挂一份。
 * 最后几节很短时滚不到参考线，所以到底时直接高亮最后一节。
 */
export function useActiveHeading(headers: readonly TocHeader[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(headers[0]?.id);
  useEffect(() => {
    if (headers.length === 0) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = document.documentElement;
      const atBottom = window.innerHeight + window.scrollY >= root.scrollHeight - BOTTOM_TOLERANCE;
      setActive(
        pickActiveId(
          headers,
          (id) => document.getElementById(id)?.getBoundingClientRect().top,
          atBottom,
        ),
      );
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [headers]);
  return active;
}

function TocList({
  headers,
  activeId,
  onNavigate,
}: {
  headers: readonly TocHeader[];
  activeId: string | undefined;
  onNavigate?: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  // 目录很长时（如 2.19 有 30 多项）当前小节保持在目录的可见区域内
  useEffect(() => {
    const item = listRef.current?.querySelector<HTMLElement>('[aria-current="location"]');
    if (item) scrollIntoContainer(item);
  }, [activeId]);
  return (
    <ul className="mll-toc__list" ref={listRef}>
      {headers.map((header) => (
        <li key={header.id}>
          <a
            className={`mll-toc__item mll-toc__item--${header.depth}${header.id === activeId ? ' is-active' : ''}`}
            href={`#${header.id}`}
            aria-current={header.id === activeId ? 'location' : undefined}
            onClick={onNavigate}
          >
            {header.text}
          </a>
        </li>
      ))}
    </ul>
  );
}

export interface TocProps {
  headers: readonly TocHeader[];
  activeId: string | undefined;
}

/** 桌面右侧目录 */
export function Toc({ headers, activeId }: TocProps) {
  if (headers.length === 0) return null;
  return (
    <nav className="mll-toc" aria-labelledby="mll-toc-title">
      <div className="mll-toc__header" id="mll-toc-title">
        <Icon name="list" size={14} />
        本页目录
      </div>
      <TocList headers={headers} activeId={activeId} />
    </nav>
  );
}

/** 手机端目录：收起为一行，显示当前小节，点开为底部抽屉 */
export function MobileToc({ headers, activeId }: TocProps) {
  const [open, setOpen] = useState(false);
  if (headers.length === 0) return null;
  const current = headers.find((header) => header.id === activeId) ?? headers[0];
  return (
    <>
      <button
        type="button"
        className="mll-mobile-toc"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="list" />
        <span className="mll-mobile-toc__label">本页目录</span>
        <span className="mll-mobile-toc__current">{current?.text}</span>
        <Icon name="chevron-down" />
      </button>
      <Drawer open={open} title="本页目录" side="bottom" onClose={() => setOpen(false)}>
        <div className="mll-toc mll-toc--drawer">
          <TocList headers={headers} activeId={activeId} onNavigate={() => setOpen(false)} />
        </div>
      </Drawer>
    </>
  );
}
