import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'go-grade-'));
const copy = join(runDir, 'target');
const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
try {
  cpSync(target, copy, { recursive: true });
  cpSync(new URL('./grade_test.go', import.meta.url), join(copy, 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', '.'], { cwd: copy, encoding: 'utf8' });
  const events = result.stdout
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  const finished = new Map();
  for (const event of events) {
    if (
      event.Test !== undefined &&
      (event.Action === 'pass' || event.Action === 'fail' || event.Action === 'skip')
    ) {
      finished.set(event.Test, event);
    }
  }
  const testcases = cases.map((item) => {
    const event = finished.get(item.goName);
    if (event?.Action === 'pass')
      return `<testcase classname="go" name="${item.title}" time="${event.Elapsed ?? 0}"/>`;
    if (event?.Action === 'skip')
      return `<testcase classname="go" name="${item.title}" time="0"><skipped/></testcase>`;
    const output = events
      .filter((entry) => entry.Test === item.goName && entry.Action === 'output')
      .map((entry) => entry.Output ?? '')
      .join('');
    const escaped = output
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
    return `<testcase classname="go" name="${item.title}" time="${event?.Elapsed ?? 0}"><failure message="判题未通过">${escaped}</failure></testcase>`;
  });
  const failures = cases.filter((item) => finished.get(item.goName)?.Action === 'fail').length;
  writeFileSync(
    resolve(report),
    `<testsuites><testsuite name="Go 判题" tests="${cases.length}" failures="${failures}">${testcases.join('')}</testsuite></testsuites>`,
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
