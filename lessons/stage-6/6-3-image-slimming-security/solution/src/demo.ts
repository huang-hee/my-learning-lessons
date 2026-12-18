import { readFileSync } from 'node:fs';

import type { Evidence, ScanResult } from './evidence.ts';
import {
  omitsBuildInputs,
  preservesResponses,
  runsWithoutRoot,
  savedBytes,
  summarizeScan,
} from './index.ts';

const evidencePath = process.argv[2] ?? new URL('../lab/evidence.example.json', import.meta.url);
const { baseline, optimized, scan } = JSON.parse(readFileSync(evidencePath, 'utf8')) as Evidence;
const bytes = savedBytes(baseline, optimized);
const describeScan: Record<ScanResult, string> = {
  'not-run': '未执行漏洞匹配',
  'database-unavailable': '漏洞库不可用，未得出匹配结论',
  'no-matches': '在给定清单和漏洞库内未匹配到已知条目',
  'matches-found': '发现匹配条目，待核查影响',
};

console.log('第 1 幕｜同口径比较体积与 HTTP 行为');
console.log(`基线 ${baseline.platform}：${baseline.sizeBytes} B`);
console.log(`优化 ${optimized.platform}：${optimized.sizeBytes} B`);
console.log(bytes === null ? '两组体积不可比较' : `基线减优化：${bytes} B`);
console.log(`HTTP 响应一致：${preservesResponses(baseline, optimized)}`);
console.log('第 2 幕｜看进程和组件证据');
console.log(`有效 UID：${baseline.effectiveUid} → ${optimized.effectiveUid}`);
console.log(`优化服务用非 root 身份运行：${runsWithoutRoot(optimized)}`);
console.log(`优化镜像未带本实验构建输入：${omitsBuildInputs(optimized)}`);
console.log(`Debian 系统包数：${baseline.debianPackageCount} → ${optimized.debianPackageCount}`);
for (const [role, image] of [
  ['基线', baseline],
  ['优化', optimized],
] as const) {
  const names = image.buildToolMatches.map((entry) => entry.split('	')[0]);
  console.log(`${role}命中的构建工具包：${names.join('、') || '零命中'}`);
}
console.log('第 3 幕｜区分清单和匹配');
console.log(`本次证据：${describeScan[summarizeScan(scan)]}`);
console.log(
  `教学样本（库不可用）：${describeScan[summarizeScan({ state: 'database-unavailable' })]}`,
);
console.log(
  `教学样本（零匹配）：${describeScan[summarizeScan({ state: 'matched', matches: [] })]}`,
);
