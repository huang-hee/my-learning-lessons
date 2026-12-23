// 页面底部的读数，半秒刷新一次。这个文件是现成的，练习里不用改。
import { useEffect, useState } from 'react';
import { renderLog } from '../ui/render-log.ts';
import { watchMainThread } from './readings.ts';

const round = (value: number) => Math.round(value);

export function Readings({ cachedRuns }: { cachedRuns: () => number }) {
  const [text, setText] = useState<string[]>([]);
  const [since, setSince] = useState(0);

  useEffect(() => {
    const thread = watchMainThread();
    renderLog.reset();
    const timer = setInterval(() => {
      const { longTasks, longest, blocking, interaction } = thread.read();
      setText([
        `长任务 ${longTasks} 个，最长 ${round(longest)} ms，超出部分合计 ${round(blocking)} ms`,
        interaction
          ? `最近一次交互 ${round(interaction.total)} ms：等待 ${round(interaction.waiting)}、处理 ${round(interaction.processing)}、呈现 ${round(interaction.presenting)}`
          : '还没有超过 16 ms 的交互',
        `消息卡片渲染 ${renderLog.total('message:')} 次，步骤面板渲染 ${renderLog.count('timeline')} 次`,
        `内存里留着 ${cachedRuns()} 次运行`,
      ]);
    }, 500);
    return () => {
      clearInterval(timer);
      thread.stop();
    };
  }, [cachedRuns, since]);

  return (
    <aside className="readings" aria-label="本页读数">
      {text.map((line) => (
        <span key={line}>{line}</span>
      ))}
      <button type="button" onClick={() => setSince(since + 1)}>
        读数清零
      </button>
    </aside>
  );
}
