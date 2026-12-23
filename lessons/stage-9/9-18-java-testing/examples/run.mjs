// 用法：node run.mjs <测试类> [--wrong] [--refactored] [--coverage]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runTests } from './report.mjs';

const [test, ...flags] = process.argv.slice(2);
const projects = ['testing', 'slices', 'containers'].map((name) => join(import.meta.dirname, name));
const first = test?.split(',')[0];
const cwd = projects.find((dir) => existsSync(join(dir, `src/test/java/demo/${first}.java`)));
if (cwd === undefined) {
  console.error('用法：node run.mjs <测试类>，如 node run.mjs LifecycleTest');
  process.exit(2);
}

const env = { ...process.env };
if (flags.includes('--wrong')) env.BUDGET = 'wrong';
if (flags.includes('--refactored')) env.DIGEST = 'refactored';
const args = [`-Dtest=${test}`];
if (flags.includes('--coverage')) args.unshift('-Pcoverage', 'clean');
if (flags.includes('--same-jvm')) args.unshift('-DreuseForks=true');

let database;
if (cwd.endsWith('slices')) {
  const cli = join(import.meta.dirname, '../../../../packages/lesson-kit/src/services/cli.ts');
  database = spawn(process.execPath, [cli, 'postgres'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const [line] = await once(database.stdout.setEncoding('utf8'), 'data');
  const url = new URL(line.trim());
  env.DATABASE_URL = `jdbc:postgresql://${url.host}${url.pathname}`;
  env.DATABASE_USER = decodeURIComponent(url.username);
  env.DATABASE_PASSWORD = decodeURIComponent(url.password);
}

runTests({ cwd, args, env, lines: 6 });

const csv = join(cwd, 'target/site/jacoco/jacoco.csv');
if (flags.includes('--coverage') && existsSync(csv)) {
  for (const row of readFileSync(csv, 'utf8').trim().split('\n').slice(1)) {
    const [, , name, , , missedBranch, branch, missedLine, line] = row.split(',').map((x) => x);
    if (name !== 'Budget') continue;
    const percent = (missed, covered) =>
      `${Math.round((100 * Number(covered)) / (Number(missed) + Number(covered)))}%`;
    console.log(
      `${name} 的覆盖率：行 ${percent(missedLine, line)}，分支 ${percent(missedBranch, branch)}`,
    );
  }
}

if (database !== undefined) {
  database.stdin.end();
  await once(database, 'exit');
}
