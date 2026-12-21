import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'go-http-grade-'));
try {
  cpSync(target, join(runDir, 'target'), { recursive: true });
  cpSync(new URL('./grade_test.go', import.meta.url), join(runDir, 'target', 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', './...'], {
    cwd: join(runDir, 'target'),
    encoding: 'utf8',
    env: {
      ...process.env,
      GOCACHE: process.env.GOCACHE ?? '/private/tmp/mll-go-build-cache',
    },
  });
  const events = result.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return undefined;
      }
    })
    .filter((event) => event?.Action === 'pass' || event?.Action === 'fail');
  const cases = events
    .filter((event) => event.Test !== undefined)
    .map(
      (event) =>
        `<testcase name="${event.Test}"${event.Action === 'fail' ? '><failure message="failed"/></testcase>' : '/>'}`,
    )
    .join('');
  writeFileSync(
    report,
    `<testsuites><testsuite name="go-http-server" tests="${events.length}" failures="${events.filter((event) => event.Action === 'fail').length}">${cases}</testsuite></testsuites>`,
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
