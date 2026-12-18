import { useState } from 'react';
import { readLocalPolicy, type PolicyResult } from './policyDesk.ts';
import './style.css';

const messages: Record<string, string> = {
  UNKNOWN_DOCUMENT: '已拒绝：只允许读取差旅制度样本。',
  FORBIDDEN: '已拒绝：请求没有来自工作台主页面。',
  READ_FAILED: '读取失败：差旅制度样本不可用。',
  BRIDGE_MISSING: '桌面桥接尚不可用，请从课程命令启动桌面示例。',
  IPC_FAILED: '桌面通信中断，请重试。',
};

export default function App() {
  const [result, setResult] = useState<PolicyResult | null>(null);
  const [pending, setPending] = useState(false);

  async function request(documentId: string) {
    setPending(true);
    setResult(null);
    try {
      setResult(await readLocalPolicy(documentId));
    } finally {
      setPending(false);
    }
  }

  const document = result?.ok ? result.document : null;
  const status = pending
    ? '正在读取样本…'
    : result?.ok
      ? '已读取制度原文'
      : result
        ? (messages[result.code] ?? '读取未完成。')
        : '待读取';

  return (
    <main>
      <header>
        <p className="context">差旅工作台 / 本地核对</p>
        <h1>差旅制度核对</h1>
        <p>住宿每晚最高能报销多少？读取已固定版本的制度原文核对。</p>
      </header>

      <section className="request" aria-labelledby="request-title">
        <div>
          <h2 id="request-title">差旅与报销</h2>
          <p className="identity">
            <code>travel</code> / <code>expense-policy</code> · 第 2 版
          </p>
        </div>
        <div className="actions">
          <button disabled={pending} onClick={() => void request('expense-policy')}>
            读取制度原文
          </button>
          <button
            className="secondary"
            disabled={pending}
            onClick={() => void request('unknown-policy')}
          >
            请求未授权文档
          </button>
        </div>
      </section>

      <section className="preview" aria-labelledby="preview-title">
        <h2 id="preview-title">制度原文</h2>
        <p className="status" role="status">
          {status}
        </p>
        {document && (
          <>
            <p className="identity">
              <code>{document.kbId}</code> / <code>{document.id}</code> · 第 {document.version} 版
            </p>
            <pre>{document.text}</pre>
          </>
        )}
      </section>
    </main>
  );
}
