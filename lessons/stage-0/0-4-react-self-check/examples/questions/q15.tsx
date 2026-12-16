import { useState } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
function ConversationList({ titles }: { titles: string[] }) {
  trace('ConversationList'); // 记一笔；假设这里渲染很慢
  return (
    <ul>
      {titles.map((title) => (
        <li key={title}>{title}</li>
      ))}
    </ul>
  );
}

export function InboxPage({ titles }: { titles: string[] }) {
  const [note, setNote] = useState('');
  return (
    <>
      <input value={note} onChange={(e) => setNote(e.target.value)} />
      <ConversationList titles={titles} />
    </>
  );
}
// endregion question

// 选项 B：把备注的 state 和输入框一起挪进单独的组件
function NoteBox() {
  const [note, setNote] = useState('');
  return <input value={note} onChange={(e) => setNote(e.target.value)} />;
}

export function InboxPageMoved({ titles }: { titles: string[] }) {
  return (
    <>
      <NoteBox />
      <ConversationList titles={titles} />
    </>
  );
}
