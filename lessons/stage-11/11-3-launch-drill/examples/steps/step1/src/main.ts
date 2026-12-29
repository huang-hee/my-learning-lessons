// 真的演练一次：node src/main.ts [--fault cut|errors|slow|exit] [--out 目录]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runDrill } from './drill.ts';
import { createLab } from './lab/lab.ts';
import { renderReport } from './report.ts';
import type { DrillPlan, Fault } from './types.ts';

const { values } = parseArgs({
  options: { fault: { type: 'string', default: 'cut' }, out: { type: 'string' } },
});
const faults: readonly Fault[] = ['cut', 'errors', 'slow', 'exit'];
const fault = faults.find((item) => item === values.fault);
if (fault === undefined) throw new Error(`--fault 只能是 ${faults.join('、')}`);

// region plan
const plan: DrillPlan = {
  id: 'reply-service-v2',
  owner: '你的名字',
  stable: 'v1',
  candidate: 'v2',
  policy: {
    windowMs: 1000,
    minRequests: 5,
    maxErrorRate: 0.05,
    maxTtftP95Ms: 500,
    breachWindows: 2,
    okWindows: 2,
  },
  steps: [10, 50],
  readyTimeoutMs: 10_000,
  fault,
  maxWindows: 10,
  actions: [
    {
      what: '发布前的检查加一条：把一个回复读到 done 事件',
      owner: '你的名字',
      doneWhen: '注入 cut 时，这条检查不通过',
    },
  ],
};
// endregion plan

const lab = await createLab({ stable: plan.stable, candidate: plan.candidate, perSecond: 100 });
try {
  const { record, failure } = await runDrill(lab, plan);
  const report = renderReport(record);
  console.log(report);
  if (failure !== null) {
    console.log(`演练没有走完：${failure}`);
    process.exitCode = 1;
  }
  if (values.out !== undefined) {
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, 'drill-record.json'), `${JSON.stringify(record, null, 2)}\n`);
    await writeFile(join(values.out, 'drill-report.md'), report);
    console.log(`已写入 ${values.out}`);
  }
} finally {
  await lab.close();
}
console.log(`用户一共发了 ${lab.clients.sent} 个请求，没有得到完整回复的 ${lab.clients.failed} 个`);
