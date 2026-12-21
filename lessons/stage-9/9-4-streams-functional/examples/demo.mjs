import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const [target] = process.argv.slice(2);
const report = join(mkdtempSync(join(tmpdir(), 'mll-demo-')), 'report.xml');
const result = spawnSync(
  'node',
  [fileURLToPath(new URL('../tests/grade.mjs', import.meta.url)), target, report],
  { encoding: 'utf8' },
);
const xml = readFileSync(report, 'utf8');
const tests = Number(xml.match(/tests="(\d+)"/)?.[1] ?? 0);
const failures = Number(xml.match(/failures="(\d+)"/)?.[1] ?? 0);
console.log(`判题示例：${tests - failures}/${tests} 条通过`);
process.exit(result.status === 0 ? 0 : 1);
