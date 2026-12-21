import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
const names = [
  'TestParseCount',
  'TestSummarize',
  'TestCountTags',
  'TestRenderReport',
  'TestRejectsNegativeCount',
];
if (!target || !report) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'go-lesson-'));
try {
  cpSync(target, runDir, { recursive: true });
  cpSync(new URL('./grade_test.go', import.meta.url), join(runDir, 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', './...'], { cwd: runDir, encoding: 'utf8' });
  const events = (result.stdout ?? '')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  const outcomes = new Map();
  for (const event of events)
    if (
      names.includes(event.Test) &&
      (event.Action === 'pass' || event.Action === 'fail' || event.Action === 'skip')
    )
      outcomes.set(event.Test, event);
  const cases = names
    .map((name) => {
      const event = outcomes.get(name);
      if (event?.Action === 'pass') return `<testcase name="${name}"/>`;
      const message = event?.Action === 'skip' ? '用例被跳过' : '实现没有满足要求';
      return `<testcase name="${name}"><failure message="${message}"/></testcase>`;
    })
    .join('');
  writeFileSync(
    report,
    `<testsuites><testsuite name="go-lesson" tests="${names.length}" failures="${names.filter((name) => outcomes.get(name)?.Action !== 'pass').length}">${cases}</testsuite></testsuites>`,
  );
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
