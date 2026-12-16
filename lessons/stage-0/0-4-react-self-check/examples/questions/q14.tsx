import { memo, useState } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
const Row = memo(function Row({ title, onOpen }: { title: string; onOpen: () => void }) {
  trace(title); // 记一笔：这一行渲染了一次
  return <li onClick={onOpen}>{title}</li>;
});

export function ConversationList({ titles }: { titles: string[] }) {
  const [note, setNote] = useState('');
  const [opened, setOpened] = useState('');
  return (
    <>
      <input value={note} onChange={(e) => setNote(e.target.value)} />
      <p>当前：{opened}</p>
      <ul>
        {titles.map((title) => (
          <Row key={title} title={title} onOpen={() => setOpened(title)} />
        ))}
      </ul>
    </>
  );
}
// endregion question
