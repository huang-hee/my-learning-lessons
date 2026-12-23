// 应用外壳：选中哪次运行、导出、读数。这个文件是现成的，练习里不用改。
import { useEffect, useMemo, useState } from 'react';
import { createFakeGateway, historyOf, runs as recentRuns } from '../gateway/fake-gateway.ts';
import { createRunCache, type Connect } from '../projection/run-cache.ts';
import { exportLoader } from './export-loader.ts';
import { Readings } from './Readings.tsx';
import { RunScreen } from './RunScreen.tsx';

type Gateway = { connect: Connect; reply: (runId: string, onEnd?: () => void) => () => void };

/** 没有人看的运行最多留几份 */
const KEEP = 3;

export function App({ createGateway = createFakeGateway }: { createGateway?: () => Gateway }) {
  const [gateway] = useState(createGateway);
  const [cache] = useState(() => createRunCache(gateway.connect, KEEP));
  const [runId, setRunId] = useState(recentRuns[0]!.id);
  const [replying, setReplying] = useState(false);
  const [note, setNote] = useState('');
  const history = useMemo(() => historyOf(runId), [runId]);

  // region retain
  useEffect(() => cache.retain(runId), [cache, runId]);
  // endregion retain

  useEffect(() => {
    if (!replying) return;
    return gateway.reply(runId, () => setReplying(false));
  }, [gateway, runId, replying]);

  // region export
  async function exportRun() {
    setNote('正在准备导出…');
    try {
      const { exportReport } = await exportLoader.load();
      const html = exportReport(cache.get(runId).getSnapshot().run);
      setNote(`已生成 ${Math.round(html.length / 1024)} KB 的网页`);
    } catch {
      setNote('没有下载到导出功能，再点一次重试');
    }
  }
  // endregion export

  return (
    <main>
      <header>
        <h1>Agent 工作台</h1>
        <label>
          运行
          <select
            value={runId}
            onChange={(event) => {
              setReplying(false);
              setRunId(event.target.value);
            }}
          >
            {recentRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.title}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setReplying(!replying)}>
          {replying ? '停止回答' : '模拟一段回答'}
        </button>
        <button
          type="button"
          onPointerEnter={exportLoader.preload}
          onFocus={exportLoader.preload}
          onClick={() => void exportRun()}
        >
          导出记录
        </button>
        <span role="status">{note}</span>
      </header>
      <RunScreen key={runId} store={cache.get(runId)} history={history} />
      <Readings cachedRuns={cache.size} />
    </main>
  );
}
