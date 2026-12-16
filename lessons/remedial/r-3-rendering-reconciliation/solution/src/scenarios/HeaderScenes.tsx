import { useState, type ReactNode } from 'react';
import { countRender } from './renderLog.ts';

// region scene
function Avatar({ name }: { name: string }) {
  countRender('Avatar');
  return <span className="avatar">{name.slice(0, 1)}</span>;
}

// 场景 ③-a：Avatar 写在 InlineHeader 里面。点一次「置顶」，Avatar 渲染几次？
export function InlineHeader() {
  const [pinned, setPinned] = useState(false);
  return (
    <header>
      <button type="button" onClick={() => setPinned((value) => !value)}>
        {pinned ? '取消置顶' : '置顶'}
      </button>
      <Avatar name="小助手" />
    </header>
  );
}

// 场景 ③-b：Avatar 由外面作为 children 传进来。点一次「置顶」，Avatar 渲染几次？
function HeaderShell({ children }: { children: ReactNode }) {
  const [pinned, setPinned] = useState(false);
  return (
    <header>
      <button type="button" onClick={() => setPinned((value) => !value)}>
        {pinned ? '取消置顶' : '置顶'}
      </button>
      {children}
    </header>
  );
}

export function ShellHeader() {
  return (
    <HeaderShell>
      <Avatar name="小助手" />
    </HeaderShell>
  );
}
// endregion scene
