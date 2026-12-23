// region imports
import { memo } from 'react';
import type { Message } from '../gateway/fake-gateway.ts';
import type { Reply } from '../projection/live-run.ts';
import { VirtualList } from '../ui/virtual-list/VirtualList.tsx';
import { MessageCard } from './MessageCard.tsx';
// endregion imports

// region card
/** 历史消息的对象从头到尾不变，memo 才拦得住 */
const HistoryCard = memo(MessageCard);
// endregion card

type Props = { history: readonly Message[]; reply: Reply | null };

// region view
export function SessionView({ history, reply }: Props) {
  return (
    <section className="panel" aria-labelledby="session-title">
      <h2 id="session-title">会话</h2>
      <VirtualList
        label="对话记录"
        className="scroller"
        estimateHeight={160}
        count={history.length + (reply ? 1 : 0)}
        getKey={(index) => history[index]?.id ?? 'reply'}
        renderItem={(index) => {
          const message = history[index];
          if (message) return <HistoryCard message={message} />;
          return reply && <MessageCard message={{ ...reply, role: 'agent' }} />;
        }}
      />
    </section>
  );
}
// endregion view
