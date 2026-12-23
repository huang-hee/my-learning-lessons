// region imports
import { useState } from 'react';
import type { ToolSpan } from '../projection/model.ts';
import { useRenderLog } from '../ui/render-log.ts';
import { StepList } from './StepList.tsx';
import { searchSteps } from './step-search.ts';
// endregion imports

// region panel
export function TimelinePanel({ steps }: { steps: readonly ToolSpan[] }) {
  useRenderLog('timeline');
  const [query, setQuery] = useState('');
  const found = searchSteps(steps, query);
  // endregion panel

  // region view
  return (
    <section className="panel" aria-labelledby="timeline-title">
      <h2 id="timeline-title">运行步骤</h2>
      <label>
        筛选步骤
        <input
          type="search"
          value={query}
          placeholder="名称、参数或结果里的文字"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <p role="status">
        {found.length.toLocaleString('zh-CN')} / {steps.length.toLocaleString('zh-CN')} 步
      </p>
      <StepList steps={found} />
    </section>
  );
}
// endregion view
