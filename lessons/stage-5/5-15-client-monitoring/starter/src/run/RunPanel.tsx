// 运行详情，外加几个故意出错的按钮。练习里不用改。
import { useEffect, useState } from 'react';
import type { Gateway } from '../gateway/gateway.ts';
import { ErrorBoundary } from '../ui/ErrorBoundary.tsx';

type Approval = { id: string; request?: { arguments: { note: string } } };

/** 服务端漏给了 request，这里会在渲染时抛错 */
function ApprovalCard({ approval }: { approval: Approval }) {
  return <p>待确认：{approval.request!.arguments.note}</p>;
}

/** 把对象直接放进了页面，抛错的是 React，堆栈里没有自己的代码 */
function PolicyNote() {
  return <p>{{ limit: 650 } as never}</p>;
}

function parseLimit(text: string): number {
  // 解析失败的消息里带着原文，这种消息不能上报
  return (JSON.parse(text) as { limit: number }).limit;
}

export function RunPanel({ gateway, runId }: { gateway: Gateway; runId: string }) {
  const [title, setTitle] = useState('');
  const [approval, setApproval] = useState<Approval>();
  const [noted, setNoted] = useState(false);
  const [broken, setBroken] = useState(0);

  useEffect(() => {
    let current = true;
    gateway.loadRun(runId).then(
      (run) => current && setTitle(`${run.title}，${run.steps} 步`),
      () => current && setTitle('没有读到这次运行'),
    );
    return () => {
      current = false;
    };
  }, [gateway, runId]);

  return (
    <section className="panel" aria-labelledby="run-title">
      <h2 id="run-title">运行 {runId}</h2>
      <p>{title}</p>
      <ErrorBoundary label="确认卡片">
        {approval && <ApprovalCard approval={approval} />}
      </ErrorBoundary>
      <ErrorBoundary label="制度说明">{noted && <PolicyNote />}</ErrorBoundary>
      <h3>制造一个错误</h3>
      <div className="row">
        <button type="button" onClick={() => setApproval({ id: 'approval_1' })}>
          渲染时出错
        </button>
        <button type="button" onClick={() => setNoted(true)}>
          React 抛错
        </button>
        <button type="button" onClick={() => parseLimit('{"limit": 650, "备注": 张伟的行程}')}>
          点击时出错
        </button>
        <button
          type="button"
          onClick={() => void Promise.reject(new Error('token=demo-only 已过期'))}
        >
          拒绝没人处理
        </button>
        <button
          type="button"
          onClick={() => {
            for (let index = 0; index < 50; index += 1) {
              setTimeout(() => parseLimit('坏数据'), index * 20);
            }
          }}
        >
          连续错 50 次
        </button>
        <button type="button" onClick={() => setBroken(broken + 1)}>
          图片加载失败
        </button>
        {broken > 0 && <img key={broken} src={`/missing.png?${broken}`} alt="示意图" />}
      </div>
    </section>
  );
}
