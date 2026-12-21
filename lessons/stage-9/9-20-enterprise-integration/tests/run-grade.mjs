import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);

const tests = new URL('.', import.meta.url).pathname;
const buildArgs = ['-q', '-f', join(target, 'pom.xml'), 'package', '-DskipTests'];
if (process.env.MLL_MAVEN_REPO !== undefined)
  buildArgs.unshift(`-Dmaven.repo.local=${process.env.MLL_MAVEN_REPO}`);
const build = spawnSync('mvn', buildArgs, { encoding: 'utf8' });
if (build.status !== 0) {
  if (build.stdout !== null) process.stdout.write(build.stdout);
  if (build.stderr !== null) process.stderr.write(build.stderr);
  process.exit(build.status ?? 1);
}
const args = ['-q', '-f', join(tests, 'pom.xml'), '-Dtarget=' + target, 'test'];
args.push('-DsolutionClasses=' + resolve(target, 'target', 'classes'));
if (process.env.MLL_MAVEN_REPO !== undefined) {
  args.unshift(`-Dmaven.repo.local=${process.env.MLL_MAVEN_REPO}`);
}
const result = spawnSync('mvn', args, { encoding: 'utf8' });
const reportDir = join(tests, 'target', 'surefire-reports');
let files;
try {
  files = readdirSync(reportDir).filter((name) => /^TEST-.*\.xml$/.test(name));
} catch {
  // Maven 没有生成报告时写出失败用例，避免上层把它误判成没有测试。
}
const suites = files
  .map((name) => readFileSync(join(reportDir, name), 'utf8').replace(/^<\?xml[^>]*>\s*/, ''))
  .join('');
const fallback =
  suites === ''
    ? '<testsuite name="Maven" tests="1" failures="1"><testcase name="判题测试没能运行"><error message="Maven 没有生成 Surefire 报告"/></testcase></testsuite>'
    : '';
writeFileSync(report, `<testsuites>${suites}${fallback}</testsuites>`);
if (result.stdout !== null) process.stdout.write(result.stdout);
if (result.stderr !== null) process.stderr.write(result.stderr);
process.exit(result.status ?? 1);
