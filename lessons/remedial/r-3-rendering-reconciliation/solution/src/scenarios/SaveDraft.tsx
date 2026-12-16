import { useState } from 'react';
import { countRender } from './renderLog.ts';

/** 模拟保存草稿的请求：10 毫秒后返回保存时间 */
function saveDraft(): Promise<string> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(new Date().toLocaleTimeString('zh-CN')), 10);
  });
}

// region scene
// 场景 ①：点一次「保存」，SaveDraft 渲染几次？
export function SaveDraft() {
  countRender('SaveDraft');
  const [status, setStatus] = useState('未保存');
  const [saves, setSaves] = useState(0);
  const [savedAt, setSavedAt] = useState('');

  async function handleSave() {
    setStatus('保存中');
    setSaves((count) => count + 1);
    const time = await saveDraft();
    setStatus('已保存');
    setSavedAt(time);
  }

  return (
    <p>
      <button type="button" onClick={() => void handleSave()}>
        保存
      </button>{' '}
      {status}，第 {saves} 次{savedAt && `，${savedAt}`}
    </p>
  );
}
// endregion scene
