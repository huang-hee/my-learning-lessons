import { useEffect, useState } from 'react';
import { openLog, type LogLine } from './api.ts';

/** 页面上最多留多少行 */
const LIMIT = 200;

// #region log-panel
/** 一个步骤的日志。只在选中它的时候才有这个组件，也就只在那时才接收 */
export function LogPanel({ runId, nodeId }: { runId: string; nodeId: string }) {
  const [lines, setLines] = useState<readonly LogLine[]>([]);
  useEffect(
    () =>
      openLog(runId, nodeId, {
        onMessage: (line) =>
          setLines((before) =>
            // 重连以后可能又发来一遍
            line.id <= (before.at(-1)?.id ?? 0) ? before : [...before, line].slice(-LIMIT),
          ),
      }),
    [runId, nodeId],
  );
  const dropped = (lines[0]?.id ?? 1) - 1;
  return (
    <section className="log-panel" aria-label="日志">
      <h3>日志</h3>
      {dropped > 0 && <p>前面还有 {dropped} 行，没有显示</p>}
      {lines.length === 0 && <p>还没有日志</p>}
      <ol>
        {lines.map((line) => (
          <li key={line.id}>{line.text}</li>
        ))}
      </ol>
    </section>
  );
}
// #endregion log-panel
