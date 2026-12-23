// 模拟别处发生的事。这个文件是现成的，练习里不用改。
import { useState, type ReactElement } from 'react';
import type { Review } from './contracts.ts';
import { restartDemo } from './demo.ts';
import type { Server } from './server.ts';

export function DemoPanel({ review, server }: { review: Review; server: Server }): ReactElement {
  const [notice, setNotice] = useState('');
  const { key, original } = review;
  const actions: [string, string, () => void][] = [
    [
      '另一位审核人同意',
      '已经用原来的参数同意，这个窗口还没同步。',
      () => server.decideElsewhere(key, { decision: 'approve', arguments: original }),
    ],
    [
      '另一位审核人拒绝',
      '已经拒绝，这个窗口还没同步。',
      () => server.decideElsewhere(key, { decision: 'reject' }),
    ],
    [
      '别处取消任务',
      '任务已经取消，这个窗口还没同步。',
      () => server.append(key.run_id, { type: 'run.cancelled', data: {} }),
    ],
    ['下一次提交送不到', '下一次提交会断在路上，服务端收不到。', () => server.loseNext('request')],
    ['下一次响应丢失', '下一次提交会生效，但响应回不来。', () => server.loseNext('response')],
    ['同步', '已同步。', server.notify],
  ];
  return (
    <details className="simulation">
      <summary>模拟别处发生的事</summary>
      <div className="actions">
        {actions.map(([label, message, run]) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              run();
              setNotice(message);
            }}
          >
            {label}
          </button>
        ))}
        <button type="button" onClick={restartDemo}>
          重新开始演示
        </button>
      </div>
      <p>{notice}</p>
    </details>
  );
}
