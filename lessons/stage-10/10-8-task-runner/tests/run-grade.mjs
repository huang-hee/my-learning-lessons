import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'go-task-runner-'));
try {
  const copy = join(runDir, 'target');
  cpSync(target, copy, { recursive: true });
  cpSync(new URL('./grade_test.go', import.meta.url), join(copy, 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', './...'], { cwd: copy, encoding: 'utf8' });
  const cases = new Map();
  for (const line of `${result.stdout ?? ''}`.split('\n')) {
    if (line.trim() === '') continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.Test === undefined || !['pass', 'fail', 'skip'].includes(event.Action)) continue;
    cases.set(event.Test, event);
  }
  const escape = (value) =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const tests = [...cases.values()];
  const xml = tests
    .map((event) => {
      const body = escape(event.Output ?? '');
      const failure =
        event.Action === 'fail'
          ? `<failure message="${escape((event.Output ?? '').trim())}">${body}</failure>`
          : '';
      return `<testcase classname="go.taskrunner" name="${escape(event.Test)}">${failure}</testcase>`;
    })
    .join('');
  writeFileSync(
    report,
    `<testsuites><testsuite name="go-task-runner" tests="${tests.length}" failures="${tests.filter((x) => x.Action === 'fail').length}">${xml}</testsuite></testsuites>`,
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
