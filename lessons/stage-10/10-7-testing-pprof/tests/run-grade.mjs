import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'go-grade-'));
try {
  cpSync(target, runDir, { recursive: true });
  cpSync(new URL('./grade_test.go', import.meta.url), join(runDir, 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', './...'], {
    cwd: runDir,
    encoding: 'utf8',
    env: { ...process.env, GOCACHE: process.env.GOCACHE ?? join(runDir, 'go-cache') },
  });
  const events = result.stdout
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const event = JSON.parse(line);
        return event.Action === 'pass' || event.Action === 'fail' ? [event] : [];
      } catch {
        return [];
      }
    })
    .filter((event) => event.Test && !event.Test.includes('/'));
  const escape = (value) =>
    String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const cases = events
    .map((event) =>
      event.Action === 'pass'
        ? `<testcase name="${escape(event.Test)}"/>`
        : `<testcase name="${escape(event.Test)}"><failure message="go test failed"/></testcase>`,
    )
    .join('');
  writeFileSync(
    report,
    `<testsuites><testsuite name="go-testing-pprof" tests="${events.length}">${cases}</testsuite></testsuites>`,
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
