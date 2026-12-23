// 认不出的消息先登记哪一句：按出现次数排，再看它是固定的还是每次都变。数据是编的，描述用的是课里的代码。
//   node examples/unrecognized.ts
import { describeError } from '../solution/src/diagnostics/describe-error.ts';
import type { ErrorInfo } from '../solution/src/diagnostics/report.ts';

const site = 'http://workbench.test';
Object.assign(globalThis, { location: new URL(site) });

function thrown(message: string, column: number): ErrorInfo {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at f (${site}/assets/index-B1xK9vQ2.js:1:${column})`;
  return describeError(error);
}
const infos = [
  ...Array.from({ length: 120 }, () =>
    thrown('The play() request was interrupted by a call to pause(). https://goo.gl/LdLk22', 9120),
  ),
  ...Array.from({ length: 80 }, (_, index) => thrown(`员工 ${1000 + index} 不存在`, 20344)),
  ...Array.from({ length: 50 }, () => thrown('x is not a function', 77)),
];

// region rank
const groups = new Map<string, ErrorInfo[]>();
for (const info of infos.filter(({ digest }) => digest !== undefined)) {
  groups.set(info.fingerprint, [...(groups.get(info.fingerprint) ?? []), info]);
}
for (const group of [...groups.values()].sort((left, right) => right.length - left.length)) {
  const texts = new Set(group.map(({ digest }) => digest)).size;
  const { message, frames } = group[0]!;
  console.log(`${group.length} 次，${texts} 种摘要  ${message}  ${frames[0]}`);
}
// endregion rank
