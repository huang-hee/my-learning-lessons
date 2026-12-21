import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [target, report] = process.argv.slice(2);
if (target === undefined || report === undefined) process.exit(2);

const tests = fileURLToPath(new URL('.', import.meta.url));
const runDir = mkdtempSync(join(tmpdir(), 'mll-java-grade-'));
try {
  process.exitCode = grade();
} finally {
  rmSync(runDir, { recursive: true, force: true });
}

function grade() {
  const source = realpathSync(target);
  const candidate = join(runDir, 'candidate');
  const previousBuild = join(source, 'target');
  cpSync(source, candidate, {
    recursive: true,
    filter: (path) => path !== previousBuild,
  });
  const build = runMaven(join(candidate, 'pom.xml'), ['package', '-DskipTests']);
  if (build.status !== 0) {
    writeReport(failure('学习者项目未能编译'));
    return build.status ?? 1;
  }

  const buildDir = join(runDir, 'judge');
  const result = runMaven(join(tests, 'pom.xml'), [
    `-Dtarget=${source}`,
    `-DsolutionClasses=${join(candidate, 'target', 'classes')}`,
    `-DgradeBuildDir=${buildDir}`,
    'test',
  ]);
  const reportDir = join(buildDir, 'surefire-reports');
  let files = [];
  try {
    files = readdirSync(reportDir).filter((name) => /^TEST-.*\.xml$/.test(name));
  } catch {
    // Maven 没有生成报告时写出失败用例。
  }
  const suites = files
    .map((name) => readFileSync(join(reportDir, name), 'utf8').replace(/^<\?xml[^>]*>\s*/, ''))
    .join('');
  writeReport(suites || failure('Maven 没有生成 Surefire 报告'));
  return result.status === 0 && !suites ? 1 : (result.status ?? 1);
}

function runMaven(pom, args) {
  const repo = process.env.MLL_MAVEN_REPO;
  const options = repo === undefined ? [] : [`-Dmaven.repo.local=${repo}`];
  const result = spawnSync('mvn', ['-q', '-f', pom, ...options, ...args], { encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) process.stderr.write(`${result.error.message}\n`);
  return result;
}

function failure(message) {
  return `<testsuite name="Maven" tests="1" failures="1"><testcase name="判题测试没能运行"><error message="${message}"/></testcase></testsuite>`;
}

function writeReport(suites) {
  writeFileSync(report, `<testsuites>${suites}</testsuites>`);
}
