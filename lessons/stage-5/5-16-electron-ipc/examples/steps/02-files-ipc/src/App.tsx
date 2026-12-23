import { useState } from 'react';
import type { Platform } from './platform.ts';
import { useDesk } from './useDesk.ts';
import './style.css';

const DOCUMENT_ID = 'expense-policy';

export default function App() {
  if (!window.platform) {
    return (
      <main>
        <p role="status">桌面能力尚不可用：预加载脚本没有暴露 platform。</p>
      </main>
    );
  }
  return <Workbench platform={window.platform} />;
}

function Workbench({ platform }: { platform: Platform }) {
  const desk = useDesk(platform);
  const [note, setNote] = useState('');
  const { folder, document } = desk;

  return (
    <main>
      <header>
        <p className="context">差旅工作台 / 本地核对</p>
        <h1>差旅制度核对</h1>
        <p>住宿每晚最高能报销多少？从你授权的资料文件夹里打开制度原文核对。</p>
      </header>

      <section className="request" aria-labelledby="folder-title">
        <div>
          <h2 id="folder-title">资料文件夹</h2>
          <p className="identity">{folder ? folder.name : '还没有授权任何文件夹'}</p>
        </div>
        <div className="actions">
          <button onClick={() => void desk.pickFolder()}>选择资料文件夹</button>
          <button className="secondary" disabled={!folder} onClick={() => void desk.forgetFolder()}>
            撤销授权
          </button>
        </div>
        <p className="status" role="status" aria-label="文件夹状态">
          {desk.status}
        </p>
      </section>

      <section className="preview" aria-labelledby="preview-title">
        <div className="actions">
          <h2 id="preview-title">制度原文</h2>
          <button disabled={!folder} onClick={() => void desk.readPolicy(DOCUMENT_ID)}>
            读取制度原文
          </button>
        </div>
        {document && (
          <>
            <p className="identity">
              <code>{document.kbId}</code> / <code>{document.id}</code> · 第 {document.version} 版
            </p>
            <pre>{document.text}</pre>
          </>
        )}
      </section>

      <section className="preview" aria-labelledby="note-title">
        <h2 id="note-title">核对记录</h2>
        <textarea
          aria-labelledby="note-title"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="actions">
          <button
            disabled={!folder || note === ''}
            onClick={() => void desk.saveNote(DOCUMENT_ID, note)}
          >
            保存核对记录
          </button>
          <span className="identity" role="status" aria-label="保存结果">
            {desk.noteStatus}
          </span>
          <a href="https://www.electronjs.org/docs/latest/tutorial/security" target="_blank">
            Electron 安全指南
          </a>
        </div>
      </section>
    </main>
  );
}
