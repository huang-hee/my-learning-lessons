// 页面组件：只通过 props 拿数据，三版共用，不用改。
// 每个区块在函数体里调用 countRender 记下渲染次数，并把次数显示在右上角。

import type { ReactElement, ReactNode } from 'react';
import {
  initialConversations,
  type Conversation,
  type ConversationActions,
  type UnreadSummary,
} from './model.ts';
import { countRender } from './renderLog.ts';

/** 区块名称：页面上显示的标题，也是判题读渲染次数时用的名字。 */
export const PANELS = {
  search: '搜索框',
  list: '会话列表',
  badge: '未读数',
  detail: '会话详情',
  toolbar: '工具栏',
  footer: '页脚',
} as const;

function Panel({
  name,
  renders,
  children,
}: {
  name: string;
  renders: number;
  children: ReactNode;
}) {
  return (
    <section className="panel" aria-label={name}>
      <header className="panel__header">
        <h2 className="panel__title">{name}</h2>
        {/* key 随次数变化：数字一变就重新挂载这个标签，闪一下，看得出谁刚渲染过 */}
        <span key={renders} className="panel__renders" data-renders={renders}>
          渲染 {renders} 次
        </span>
      </header>
      {children}
    </section>
  );
}

export function SearchBox({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const renders = countRender(PANELS.search);
  return (
    <Panel name={PANELS.search} renders={renders}>
      <input
        className="search"
        type="search"
        aria-label="搜索会话"
        placeholder="按标题搜索"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
      />
    </Panel>
  );
}

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
}: {
  conversations: readonly Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const renders = countRender(PANELS.list);
  return (
    <Panel name={PANELS.list} renders={renders}>
      {conversations.length === 0 ? (
        <p className="muted">没有匹配的会话</p>
      ) : (
        <ul className="rows">
          {conversations.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="row"
                aria-pressed={item.id === selectedId}
                aria-label={item.unread > 0 ? `${item.title}，${item.unread} 条未读` : item.title}
                onClick={() => onSelect(item.id)}
              >
                <span>{item.title}</span>
                {item.unread > 0 && <span className="row__unread">{item.unread}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function UnreadBadge({ total, chats }: UnreadSummary) {
  const renders = countRender(PANELS.badge);
  return (
    <Panel name={PANELS.badge} renders={renders}>
      <p className="badge" data-testid="unread-summary">
        {total === 0 ? '没有未读消息' : `${total} 条未读 · ${chats} 个会话`}
      </p>
    </Panel>
  );
}

export function ConversationDetail({ conversation }: { conversation: Conversation | null }) {
  const renders = countRender(PANELS.detail);
  return (
    <Panel name={PANELS.detail} renders={renders}>
      {conversation === null ? (
        <p className="muted">还没有选中会话</p>
      ) : (
        <>
          <p className="detail__title" data-testid="detail-title">
            {conversation.title}
          </p>
          <p className="muted">
            {conversation.unread === 0 ? '没有未读消息' : `打开后又来了 ${conversation.unread} 条`}
          </p>
        </>
      )}
    </Panel>
  );
}

/** 只用到操作、不读任何状态：状态怎么变都和它无关。会话名单是固定的，直接用初始数据。 */
export function Toolbar({
  onReceive,
  onMarkAllRead,
}: {
  onReceive: ConversationActions['receive'];
  onMarkAllRead: ConversationActions['markAllRead'];
}) {
  const renders = countRender(PANELS.toolbar);
  return (
    <Panel name={PANELS.toolbar} renders={renders}>
      <p className="muted">模拟收到新消息：</p>
      <div className="actions">
        {initialConversations.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={`让「${item.title}」收到一条新消息`}
            onClick={() => onReceive(item.id)}
          >
            {item.title}
          </button>
        ))}
      </div>
      <button type="button" className="primary" onClick={onMarkAllRead}>
        全部标为已读
      </button>
    </Panel>
  );
}

/** 不用任何数据：它重新渲染，只可能是因为渲染它的父组件重新渲染了。 */
export function PageFooter() {
  const renders = countRender(PANELS.footer);
  return (
    <Panel name={PANELS.footer} renders={renders}>
      <p className="muted">示例数据，切换版本或刷新页面恢复初始状态。</p>
    </Panel>
  );
}

/** 页面布局：各区块作为 props 传进来，布局本身不读状态。 */
export function PageLayout(slots: {
  search: ReactElement;
  list: ReactElement;
  badge: ReactElement;
  detail: ReactElement;
  toolbar: ReactElement;
  footer: ReactElement;
}) {
  return (
    <div className="layout">
      <div className="layout__side">
        {slots.search}
        {slots.list}
      </div>
      <div className="layout__main">
        {slots.badge}
        {slots.detail}
        {slots.toolbar}
      </div>
      <div className="layout__footer">{slots.footer}</div>
    </div>
  );
}
