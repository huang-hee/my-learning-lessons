import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const targetArg = valueAfter(args, '--target');
const reportArg = valueAfter(args, '--junit');

if (targetArg === undefined || reportArg === undefined) {
  process.stderr.write('用法：node run-contract.mjs --target <实现目录> --junit <报告文件>\n');
  process.exitCode = 2;
} else {
  const target = resolve(targetArg);
  const report = resolve(reportArg);
  const temporaryRepo =
    process.env.MLL_MAVEN_REPO === undefined
      ? mkdtempSync(join(tmpdir(), 'agent-core-maven-'))
      : undefined;
  const mavenRepo = process.env.MLL_MAVEN_REPO ?? join(temporaryRepo, 'repo');
  const environment = { ...process.env, MLL_MAVEN_REPO: mavenRepo };

  try {
    const build = await run(
      'mvn',
      ['-q', `-Dmaven.repo.local=${mavenRepo}`, '-f', join(target, 'pom.xml'), 'package'],
      {
        cwd: target,
        env: environment,
      },
    );
    if (build.output !== '') process.stdout.write(build.output);
    if (build.code !== 0) {
      writeFailureReport(
        report,
        `Maven package 失败（退出码 ${build.code ?? 'unknown'}）\n${build.output}`,
      );
      process.exitCode = build.code ?? 1;
    } else {
      const contract = await run(
        process.execPath,
        [
          join(dirname(new URL(import.meta.url).pathname), 'src/cli.ts'),
          '--target',
          target,
          '--junit',
          report,
        ],
        { cwd: process.cwd(), env: environment },
      );
      if (contract.output !== '') process.stdout.write(contract.output);
      if (!existsSync(report)) {
        writeFailureReport(
          report,
          `契约测试未生成 JUnit 报告（退出码 ${contract.code ?? 'unknown'}）\n${contract.output}`,
        );
      }
      process.exitCode = contract.code ?? 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeFailureReport(report, message);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    if (temporaryRepo !== undefined) rmSync(temporaryRepo, { recursive: true, force: true });
  }
}

function valueAfter(values, name) {
  const index = values.indexOf(name);
  return index === -1 ? undefined : values[index + 1];
}

function run(file, commandArgs, options) {
  return new Promise((resolveResult, reject) => {
    const child = spawn(file, commandArgs, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.once('error', reject);
    child.once('close', (code) =>
      resolveResult({ code, output: Buffer.concat(chunks).toString('utf8') }),
    );
  });
}

function writeFailureReport(report, output) {
  const escaped = output
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
  writeFileSync(
    report,
    `<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="Agent Core"><testcase classname="Agent Core" name="契约测试未能运行"><error message="测试命令失败">${escaped}</error></testcase></testsuite>`,
  );
}
