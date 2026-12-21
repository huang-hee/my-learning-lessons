import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const [target, report] = process.argv.slice(2);
if (!target || !report) process.exit(2);
const runDir = mkdtempSync(join(tmpdir(), 'mll-go-grade-'));
const isolatedTarget = join(runDir, 'target');
const labels = new Map(
  JSON.parse(readFileSync(join(import.meta.dirname, 'cases.json'), 'utf8')).map((item) => [
    item.name,
    item.description,
  ]),
);
try {
  cpSync(target, isolatedTarget, { recursive: true });
  cpSync(join(import.meta.dirname, 'grade_test.go'), join(isolatedTarget, 'grade_test.go'));
  const result = spawnSync('go', ['test', '-json', './...'], {
    cwd: isolatedTarget,
    encoding: 'utf8',
    env: { ...process.env, GOCACHE: process.env.GOCACHE ?? join(runDir, 'go-cache') },
  });
  const outcomes = new Map();
  for (const line of `${result.stdout ?? ''}`.split('\n')) {
    if (line.trim() === '') continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!event.Test || !event.Action) continue;
    if (event.Action === 'run') outcomes.set(event.Test, { status: 'running', output: '' });
    if (event.Action === 'output' && outcomes.has(event.Test))
      outcomes.get(event.Test).output += event.Output ?? '';
    if (event.Action === 'pass' || event.Action === 'fail' || event.Action === 'skip') {
      outcomes.set(event.Test, {
        status: event.Action,
        output: outcomes.get(event.Test)?.output ?? '',
      });
    }
  }
  const escape = (value) =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const entries = [...outcomes].filter(([, value]) => value.status !== 'running');
  const suite = entries
    .map(([name, value]) => {
      const body = `<system-out>${escape(value.output)}</system-out>`;
      const failure =
        value.status === 'fail'
          ? `<failure message="判题用例失败">${escape(value.output)}</failure>`
          : '';
      const skipped = value.status === 'skip' ? '<skipped/>' : '';
      return `<testcase name="${escape(labels.get(name) ?? name)}">${failure}${skipped}${body}</testcase>`;
    })
    .join('');
  const fallback =
    entries.length === 0
      ? '<testcase name="Go 测试启动失败"><failure message="没有收集到 Go 测试用例">go test 没有输出 JSON 测试事件</failure></testcase>'
      : '';
  writeFileSync(
    report,
    `<testsuites><testsuite name="go test" tests="${entries.length || 1}" failures="${entries.filter(([, value]) => value.status === 'fail').length || (entries.length ? 0 : 1)}">${suite}${fallback}</testsuite></testsuites>`,
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
} finally {
  rmSync(runDir, { recursive: true, force: true });
}
