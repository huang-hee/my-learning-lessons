import { handlers, mayDepend, needs, placements, situations, sketch } from './blueprint.ts';
import type { Handler, Layer, NeedId, SituationId } from './blueprint.ts';
import { accepts, documentPath, ownerOf, restore } from './index.ts';
import type { Saved, View } from './index.ts';

const a: View = { account: 'lin', runId: 'run_a', visit: 1 };
const saved: Saved = { account: 'lin', runId: 'run_a', lastSeq: 8, rows: ['等待确认'] };
const b: View = { ...a, runId: 'run_b', visit: 2 };
const source = { kbId: 'travel', docId: 'expense-policy', version: 2 };

if (process.argv.includes('--record')) printRecord();
else printActs();

function printActs(): void {
  console.log('第 1 幕　每一层放了哪些需求');
  const layers: Record<Layer, string> = {
    url: '地址栏',
    server: '服务端状态',
    stream: '事件流投影',
    draft: '本地·草稿',
    preference: '本地·偏好',
    transient: '本地·临时',
  };
  const needIds = Object.keys(needs) as NeedId[];
  for (const [layer, name] of Object.entries(layers)) {
    const items = needIds.filter((id) => placements[id]?.layer === layer);
    console.log(`${name}：${items.map((id) => `${placements[id]?.feature}/${id}`).join('、')}`);
  }
  const empty = needIds.filter((id) => !placements[id]?.feature || !placements[id].layer);
  if (empty.length > 0) console.log(`还没归位：${empty.join('、')}`);

  console.log('\n第 2 幕　事件流里的情况交给谁');
  const names: Record<Handler, string> = {
    gateway: '访问层 gateway',
    projection: '投影 projection',
    feature: '功能模块',
    app: '应用壳 app',
  };
  for (const id of Object.keys(situations) as SituationId[]) {
    const handler = handlers[id];
    console.log(`${situations[id]} → ${handler ? names[handler] : '还没填'}`);
  }

  console.log('\n第 3 幕　草图里违反边界的依赖');
  for (const { from, to, why } of sketch.filter((edge) => !mayDepend(edge.from, edge.to))) {
    console.log(`${from} → ${to}：${why}`);
  }

  console.log('\n第 4 幕　刷新与切换');
  for (const view of [a, b]) {
    const plan = restore(view, saved);
    console.log(view.runId, plan.rows.join('、') || '空列表', plan.events);
  }

  console.log('\n第 5 幕　迟到的响应');
  const again = { ...a, visit: 3 };
  console.log('第一次打开时发出的请求可写入吗？', accepts(again, a));
  console.log('第三次打开时发出的请求可写入吗？', accepts(again, { ...again }));

  console.log('\n第 6 幕　历史出处');
  console.log(documentPath(source));
}

/** 只写标题和验收：背景、方案比较和代价要自己填 */
function printRecord(): void {
  const facts = ['selectedRun', 'status', 'evidence', 'expanded'] as const;
  console.log(`# ADR 001：工作台在刷新和切换后如何恢复

**状态**：提议

## 背景


## 方案比较

| 方案 | 好处 | 代价 |
| --- | --- | --- |
|  |  |  |

## 决策


## 代价


## 什么时候重新评估


## 验收

- 事实的归属：${facts.map((fact) => `${fact} → ${ownerOf(fact)}`).join('，')}
- 从 run_a 切到 run_b，请求 ${restore(b, saved).events}
- 刷新 run_a，请求 ${restore(a, saved).events}
- 回到 run_a 后，第一次访问的响应能写入：${accepts({ ...a, visit: 3 }, a) ? '能' : '不能'}
- 历史出处读取 ${documentPath(source)}`);
}
