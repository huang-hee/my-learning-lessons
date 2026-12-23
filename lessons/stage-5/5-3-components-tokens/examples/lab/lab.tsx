import { StrictMode, useEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '../../solution/src/tokens.css';
import '../../solution/src/layout.css';
import '../../solution/src/controls.css';
import './lab.css';
import { ActionButton } from '../../solution/src/ActionButton.tsx';
import { Dialog } from '../../solution/src/Dialog.tsx';
import { ButtonLook, PlainLink } from './AsChild.tsx';
import { TrapDialog } from './TrapDialog.tsx';

function Rings(): ReactElement {
  return (
    <Section title="1 焦点环">
      <div className="row">
        <button className="action-button ring-faint">颜色太浅</button>
        <div className="clip-box">
          <button className="action-button ring-clipped">被外层裁掉</button>
        </div>
        <button className="action-button ring-shadow">只有阴影</button>
        <button className="action-button ring-both">阴影加透明轮廓</button>
        <button className="action-button ring-good">轮廓</button>
      </div>
    </Section>
  );
}

// #region portal-theme
function PortalTheme(): ReactElement {
  const [open, setOpen] = useState(false);
  const popups = (
    <>
      <p className="popup">直接挂到 body</p>
      <p className="popup" data-theme="dark">
        挂到 body，自己带着 data-theme
      </p>
    </>
  );
  return (
    <Section title="2 弹层挂到 body">
      <ActionButton variant="secondary" onClick={() => setOpen(!open)}>
        显示弹层
      </ActionButton>
      {open && createPortal(popups, document.body)}
    </Section>
  );
}
// #endregion portal-theme

function Dialogs(): ReactElement {
  const [open, setOpen] = useState<'plain' | 'trap' | 'native' | null>(null);
  const close = () => setOpen(null);
  const body = (
    <div className="actions">
      <ActionButton variant="secondary" onClick={close}>
        取消
      </ActionButton>
      <ActionButton onClick={close}>确定</ActionButton>
    </div>
  );
  return (
    <Section title="3 三种对话框">
      <div className="row">
        <ActionButton variant="secondary" onClick={() => setOpen('plain')}>
          只是盖在上面的 div
        </ActionButton>
        <ActionButton variant="secondary" onClick={() => setOpen('trap')}>
          自己圈住焦点
        </ActionButton>
        <ActionButton variant="secondary" onClick={() => setOpen('native')}>
          原生 dialog
        </ActionButton>
      </div>
      {open === 'plain' && (
        <div className="dialog">
          <h2>只是一个 div</h2>
          {body}
        </div>
      )}
      {open === 'trap' && (
        <TrapDialog title="自己圈住焦点" onClose={close}>
          {body}
        </TrapDialog>
      )}
      <Dialog open={open === 'native'} title="原生 dialog" onClose={close}>
        {body}
      </Dialog>
    </Section>
  );
}

const answer = '国内差旅住宿每晚最高报销六百五十元，超出部分需要部门负责人事先批准。';

// #region count-changes
/** 数一数播报区域的内容变了几次：每变一次，读屏就可能打断上一句重新念 */
function useChangeCount(): [RefObject<HTMLParagraphElement | null>, number] {
  const region = useRef<HTMLParagraphElement>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!region.current) return;
    const observer = new MutationObserver(() => setCount((value) => value + 1));
    observer.observe(region.current, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return [region, count];
}
// #endregion count-changes

// #region stream-announce
function Streaming(): ReactElement {
  const [length, setLength] = useState(0);
  const [whole, wholeCount] = useChangeCount();
  const [summary, summaryCount] = useChangeCount();
  const text = answer.slice(0, length);

  useEffect(() => {
    if (length === 0 || length >= answer.length) return;
    const timer = window.setTimeout(() => setLength(length + 1), 40);
    return () => window.clearTimeout(timer);
  }, [length]);

  const progress = length === 0 ? '' : length < answer.length ? '正在回答' : `回答完成：${answer}`;
  return (
    <Section title="4 流式文字的播报">
      <ActionButton variant="secondary" onClick={() => setLength(1)}>
        开始回答
      </ActionButton>
      <p ref={whole} role="status">
        {text}
      </p>
      <p className="note">整段文字都在播报区域里：变了 {wholeCount} 次</p>
      <p ref={summary} className="visually-hidden" role="status">
        {progress}
      </p>
      <p className="note">只播报开始和完成：变了 {summaryCount} 次</p>
    </Section>
  );
}
// #endregion stream-announce

function Slots(): ReactElement {
  return (
    <Section title="5 把样式交给子元素">
      <div className="row">
        <ButtonLook>
          <a href="#policy">链接，看起来像按钮</a>
        </ButtonLook>
        <ButtonLook>
          <PlainLink />
        </ButtonLook>
      </div>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="workbench" data-theme={location.hash === '#dark' ? 'dark' : 'light'}>
      <div className="lab">
        <h1>5.3 对照实验</h1>
        <Rings />
        <PortalTheme />
        <Dialogs />
        <Streaming />
        <Slots />
      </div>
    </main>
  </StrictMode>,
);
