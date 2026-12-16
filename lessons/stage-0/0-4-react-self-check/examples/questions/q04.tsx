import { useState } from 'react';

// region question
function NoteInput({ placeholder }: { placeholder: string }) {
  const [text, setText] = useState('');
  return <input placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />;
}

export function NoteForm() {
  const [isAdmin, setIsAdmin] = useState(false);
  return (
    <>
      <button onClick={() => setIsAdmin(!isAdmin)}>切换身份</button>
      {isAdmin ? <NoteInput placeholder="管理员备注" /> : <NoteInput placeholder="访客备注" />}
    </>
  );
}
// endregion question
