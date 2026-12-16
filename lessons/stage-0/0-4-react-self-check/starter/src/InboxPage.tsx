import { useState } from 'react';
import { ConversationList } from './ConversationList.tsx';
import { CONVERSATIONS } from './conversations.ts';

// 练习 4：在备注框里打字时，很慢的会话列表跟着重新渲染。ConversationList 本身不用改
export function InboxPage() {
  const [note, setNote] = useState('');
  const [openedId, setOpenedId] = useState<string | null>(null);
  const opened = CONVERSATIONS.find((conversation) => conversation.id === openedId);

  return (
    <div className="stack">
      <label className="field">
        给助手的备注
        <input value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <p>当前会话：{opened?.title ?? '未选择'}</p>
      <ConversationList conversations={CONVERSATIONS} onOpen={(id) => setOpenedId(id)} />
    </div>
  );
}
