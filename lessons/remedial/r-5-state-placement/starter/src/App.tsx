// 示例页：同一个页面的三版实现，切换时清零渲染次数、重新挂载。不用改。
import { useState, type ComponentType } from 'react';
import { ContextPage } from './context/ContextPage.tsx';
import { LiftedPage } from './lifted/LiftedPage.tsx';
import { resetRenderCounts } from './renderLog.ts';
import { StorePage } from './store/StorePage.tsx';

const VERSIONS: { id: string; label: string; Page: ComponentType }[] = [
  { id: 'lifted', label: '状态提升', Page: LiftedPage },
  { id: 'context', label: 'Context', Page: ContextPage },
  { id: 'store', label: '外部 store', Page: StorePage },
];

export function App() {
  const [versionId, setVersionId] = useState('lifted');
  // 每次切换或清零都换一个 key，让页面整个重新挂载，状态和计数一起回到初始
  const [round, setRound] = useState(0);
  const version = VERSIONS.find((item) => item.id === versionId) ?? VERSIONS[0]!;

  function restart(id: string) {
    resetRenderCounts();
    setVersionId(id);
    setRound((current) => current + 1);
  }

  return (
    <main className="app">
      <header className="app__header">
        <h1>状态放在哪里</h1>
        <p className="muted">
          {'同一个会话列表的三种写法。每个区块右上角是它的渲染次数，刚变过的数字会闪一下。' +
            '操作一次，看看哪些区块跟着渲染了。'}
        </p>
        <div className="tabs" role="group" aria-label="切换版本">
          {VERSIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === version.id}
              onClick={() => restart(item.id)}
            >
              {item.label}
            </button>
          ))}
          <button type="button" className="tabs__reset" onClick={() => restart(version.id)}>
            清零重来
          </button>
        </div>
      </header>
      <version.Page key={round} />
    </main>
  );
}
