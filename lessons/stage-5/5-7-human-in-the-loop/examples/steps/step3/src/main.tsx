import { StrictMode, useMemo, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { accounts, createDemo, evidence } from './demo.ts';
import { DemoPanel } from './DemoPanel.tsx';

const { server, clock } = createDemo();

function Demo(): ReactElement {
  const [account, setAccount] = useState<string>(accounts[0].id);
  const agent = useMemo(() => ({ ...server.agent, account }), [account]);
  return (
    <>
      <label className="account">
        当前账号
        <select value={account} onChange={(event) => setAccount(event.target.value)}>
          {accounts.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {/* 换账号时整棵子树重建，上一个人的编辑状态不会留在内存里 */}
      <App
        key={account}
        agent={agent}
        clock={clock}
        extra={(review) => (
          <>
            {review.toolName === 'save_note' && (
              <blockquote>
                制度依据 · {evidence.section}第 {evidence.version} 版：{evidence.quote}
              </blockquote>
            )}
            <DemoPanel review={review} server={server} />
          </>
        )}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
