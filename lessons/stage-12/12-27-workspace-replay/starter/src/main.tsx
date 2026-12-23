import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { createReplayFixture, scopes } from './fixtures.ts';
import './workbench.css';

function Demo() {
  const [fixture] = useState(createReplayFixture);
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState('');

  return (
    <>
      <App api={fixture.api} refresh={refresh} />
      <aside aria-label="演示控制" className="controls">
        <h2>模拟迟到结果</h2>
        <p>在晴川商旅／运营中心发起慢请求，再切换空间后交付它。</p>
        <button
          onClick={() => {
            fixture.holdNext(scopes[0]);
            setRefresh((value) => value + 1);
            setMessage('已设为延迟晴川运营中心的下一次请求。');
          }}
        >
          A 慢返回
        </button>
        <button
          onClick={() =>
            setMessage(
              fixture.settle(scopes[0])
                ? '已交付晴川运营中心的响应。'
                : '当前没有待交付的晴川响应。',
            )
          }
        >
          交付 A 响应
        </button>
        <button
          onClick={() => {
            fixture.emit(scopes[0], 'run-1', '晴川运行的迟到事件');
            setMessage('已向曾订阅周一差旅核对的回调交付事件。');
          }}
        >
          交付 A 事件
        </button>
        <button
          onClick={() => {
            setRefresh((value) => value + 1);
            setMessage('已重新读取当前工作区的运行列表。');
          }}
        >
          刷新列表
        </button>
        {message && <p role="status">{message}</p>}
      </aside>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
