// 步骤列表，只渲染看得见的几行。这个文件是现成的，练习里不用改。
import { memo } from 'react';
import { elapsed, type ToolSpan } from '../projection/model.ts';
import { useRenderLog } from '../ui/render-log.ts';
import { VirtualList } from '../ui/virtual-list/VirtualList.tsx';

export const StepList = memo(function StepList({ steps }: { steps: readonly ToolSpan[] }) {
  useRenderLog('step-list');
  return (
    <VirtualList
      label="运行步骤"
      className="scroller"
      estimateHeight={44}
      count={steps.length}
      getKey={(index) => steps[index]!.callId}
      renderItem={(index) => {
        const step = steps[index]!;
        const { query } = (step.arguments ?? {}) as { query?: string };
        return (
          <div className="step" data-step={step.callId}>
            <span>{step.name}</span>
            <span>{query}</span>
            <span>{elapsed(step, step.startedAtMs ?? 0) ?? '—'} ms</span>
          </div>
        );
      }}
    />
  );
});
