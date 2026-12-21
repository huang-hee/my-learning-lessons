import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const [target, report] = process.argv.slice(2);
if (!target || !report) process.exit(2);
const mavenArgs = ['-q', '-f', join(target, 'pom.xml'), 'test'];
if (process.env.MLL_MAVEN_REPO)
  mavenArgs.unshift(`-Dmaven.repo.local=${process.env.MLL_MAVEN_REPO}`);
const result = spawnSync('mvn', mavenArgs, { encoding: 'utf8' });
const dir = join(target, 'target', 'surefire-reports');
let files;
try {
  files = readdirSync(dir).filter((name) => /^TEST-.*\.xml$/.test(name));
} catch {
  files = [];
}
const suites = files
  .map((name) =>
    readFileSync(join(dir, name), 'utf8')
      .replace(/^<\?xml[^>]*>\s*/, '')
      .replace(/^<testsuite\b/, '<testsuite'),
  )
  .join('');
writeFileSync(report, `<testsuites>${suites}</testsuites>`);
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status ?? 1);
