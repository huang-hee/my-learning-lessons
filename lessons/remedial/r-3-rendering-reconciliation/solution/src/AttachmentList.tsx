import { useState, type FormEvent } from 'react';

// region item
interface Attachment {
  /** 加入列表时生成一次，之后不再变：React 靠它认出「还是那一行」 */
  id: string;
  name: string;
}

function createAttachment(name: string): Attachment {
  return { id: crypto.randomUUID(), name };
}
// endregion item

/** 待发送的附件：每一行可以填一句备注，可以移除，新附件加到最前面 */
export function AttachmentList({ initialNames }: { initialNames: string[] }) {
  const [items, setItems] = useState(() => initialNames.map(createAttachment));
  const [draftName, setDraftName] = useState('');

  // region actions
  function addToTop(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = draftName.trim();
    if (name === '') return;
    setItems((current) => [createAttachment(name), ...current]);
    setDraftName('');
  }

  function remove(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
  }
  // endregion actions

  // region rows
  const rows = items.map((item) => (
    <AttachmentRow key={item.id} name={item.name} onRemove={() => remove(item.id)} />
  ));
  // endregion rows

  return (
    <section className="attachments">
      <form className="attachments__add" onSubmit={addToTop}>
        <input
          aria-label="文件名"
          placeholder="文件名，如 截图.png"
          value={draftName}
          onChange={(event) => setDraftName(event.target.value)}
        />
        <button type="submit">加到最前面</button>
      </form>
      <ul className="attachments__list">{rows}</ul>
    </section>
  );
}

function AttachmentRow({ name, onRemove }: { name: string; onRemove: () => void }) {
  // 备注存在这一行自己的 state 里：React 按位置和 key 把它交给「同一行」
  const [note, setNote] = useState('');
  return (
    <li className="attachments__row">
      <span className="attachments__name">{name}</span>
      <input
        aria-label={`${name} 的备注`}
        placeholder="备注"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <button type="button" onClick={onRemove}>
        移除
      </button>
    </li>
  );
}
