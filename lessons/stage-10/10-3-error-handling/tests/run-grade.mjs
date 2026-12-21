import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [target, report] = process.argv.slice(2);
if (!target || !report) process.exit(2);
const source = realpathSync(target);
const runDir = mkdtempSync(join(tmpdir(), 'go-grade-'));
const candidate = join(runDir, 'lesson');
let result;
try {
  const previousTest = join(source, 'grade_test.go');
  cpSync(source, candidate, {
    recursive: true,
    filter: (path) => path !== previousTest,
  });
  cpSync(new URL('./grade_test.go', import.meta.url), join(candidate, 'grade_test.go'));
  result = spawnSync('go', ['test', '-json', '-count=1', './...'], {
    cwd: candidate,
    encoding: 'utf8',
  });
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
const cases = new Map();
for (const line of (result.stdout || '').split('\n')) {
  try {
    const event = JSON.parse(line);
    if (!event.Test || !['pass', 'fail', 'skip'].includes(event.Action)) continue;
    cases.set(event.Test, event);
  } catch {
    continue;
  }
}
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
let xml =
  '<testsuite name="go-errors" tests="' +
  cases.size +
  '" failures="' +
  [...cases.values()].filter((x) => x.Action === 'fail').length +
  '" skipped="' +
  [...cases.values()].filter((x) => x.Action === 'skip').length +
  '">';
for (const [name, event] of cases) {
  xml += `<testcase name="${escape(name)}">`;
  if (event.Action === 'fail') xml += `<failure message="${escape((event.Output || '').trim())}"/>`;
  if (event.Action === 'skip') xml += '<skipped/>';
  xml += '</testcase>';
}
if (cases.size === 0)
  xml += `<testcase name="Go 判题测试"><failure message="${escape(result.stderr || 'Go 测试没有生成结果')}"/></testcase>`;
xml += '</testsuite>';
writeFileSync(report, `<testsuites>${xml}</testsuites>`);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status ?? 1);
