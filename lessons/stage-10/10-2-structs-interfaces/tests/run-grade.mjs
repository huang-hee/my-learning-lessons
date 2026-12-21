import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (!target || !report) process.exit(2);
const runDir = mkdtempSync(join(process.env.TMPDIR || '/tmp', 'go-grade-'));
try {
  cpSync(target, join(runDir, 'lesson'), { recursive: true });
  cpSync(
    join(new URL('.', import.meta.url).pathname, 'grade_test.go'),
    join(runDir, 'lesson', 'grade_test.go'),
  );
  const result = spawnSync('go', ['test', '-json', './...'], {
    cwd: join(runDir, 'lesson'),
    encoding: 'utf8',
  });
  const cases = new Map();
  for (const line of result.stdout.split('\n')) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event.Test) continue;
    if (event.Action === 'run') cases.set(event.Test, { name: event.Test, output: '' });
    if (event.Action === 'output' && cases.has(event.Test))
      cases.get(event.Test).output += event.Output || '';
    if (['pass', 'fail', 'skip'].includes(event.Action) && cases.has(event.Test))
      cases.get(event.Test).action = event.Action;
  }
  const suites = [...cases.values()]
    .map((test) => {
      const failure =
        test.action === 'fail'
          ? `<failure message="failed">${escapeXml(test.output)}</failure>`
          : '';
      const skipped = test.action === 'skip' ? '<skipped/>' : '';
      return `<testsuite name="go" tests="1" failures="${test.action === 'fail' ? 1 : 0}" skipped="${test.action === 'skip' ? 1 : 0}"><testcase classname="go" name="${escapeXml(test.name)}">${failure}${skipped}</testcase></testsuite>`;
    })
    .join('');
  writeFileSync(report, `<testsuites>${suites}</testsuites>`);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
