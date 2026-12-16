import { useState } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

const saveDraft = () => new Promise((resolve) => setTimeout(resolve, 10));

// region question
// saveDraft() 发请求保存草稿，10 毫秒后返回
export function SaveButton() {
  trace('SaveButton'); // 记一笔：组件函数被调用了一次
  const [status, setStatus] = useState('未保存');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setStatus('保存中');
    setSaving(true);
    await saveDraft();
    setStatus('已保存');
    setSaving(false);
  }

  return (
    <button disabled={saving} onClick={() => void handleSave()}>
      {status}
    </button>
  );
}
// endregion question
