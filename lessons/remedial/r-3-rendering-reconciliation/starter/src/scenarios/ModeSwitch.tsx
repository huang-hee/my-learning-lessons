import { useEffect, useState } from 'react';
import { countMount } from './renderLog.ts';

// region scene
function DraftBox({ label }: { label: string }) {
  const [text, setText] = useState('');
  useEffect(() => countMount('DraftBox'), []);
  return (
    <label>
      {label}
      <input value={text} onChange={(event) => setText(event.target.value)} />
    </label>
  );
}

// 场景 ④-a：两个分支都是 DraftBox。点两次「切换」，DraftBox 新挂载几次？
export function ModeSwitch() {
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  return (
    <div>
      <button type="button" onClick={() => setMode(mode === 'edit' ? 'preview' : 'edit')}>
        切换
      </button>
      {mode === 'edit' ? <DraftBox label="编辑" /> : <DraftBox label="预览" />}
    </div>
  );
}

// 场景 ④-b：只多了一个 key。点两次「切换」，DraftBox 新挂载几次？
export function KeyedModeSwitch() {
  const [mode, setMode] = useState<'edit' | 'preview'>('edit');
  return (
    <div>
      <button type="button" onClick={() => setMode(mode === 'edit' ? 'preview' : 'edit')}>
        切换
      </button>
      <DraftBox key={mode} label={mode === 'edit' ? '编辑' : '预览'} />
    </div>
  );
}
// endregion scene
