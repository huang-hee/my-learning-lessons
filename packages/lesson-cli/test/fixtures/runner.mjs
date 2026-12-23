// 假的判题命令：按被测目录里 mode.txt 的内容模拟各种结果，用来测 lesson-cli 的判题流程
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [target, report] = process.argv.slice(2);
const mode = readFileSync(join(target, 'mode.txt'), 'utf8').trim();

const junit = (cases) =>
  `<?xml version="1.0"?><testsuites><testsuite name="t">${cases}</testsuite></testsuites>`;

if (mode === 'pass') {
  writeFileSync(report, junit('<testcase name="要求一"/><testcase name="要求二"/>'));
  process.exit(0);
}
if (mode === 'fail') {
  writeFileSync(
    report,
    junit(
      '<testcase name="要求一"/>' +
        '<testcase name="要求二"><failure message="说明文字&#10;期望：1&#10;实际：2">at stack (a.ts:1:1)</failure></testcase>',
    ),
  );
  console.log('测试工具的原始输出');
  process.exit(1);
}
if (mode === 'import-error') {
  // 学习者的代码一加载就报错：测试工具照样写出报告，整个测试文件记为一条失败
  writeFileSync(
    report,
    junit(
      '<testcase classname="tests/a.test.ts" name="tests/a.test.ts"><failure message="SyntaxError: Unexpected token"/></testcase>',
    ),
  );
  process.exit(1);
}
if (mode.startsWith('port-taken')) {
  // 判题代码发现端口被占：第一次写下说明，第二次正常（always 时每次都写）
  const again = join(target, 'attempts.txt');
  const attempts = (existsSync(again) ? Number(readFileSync(again, 'utf8')) : 0) + 1;
  writeFileSync(again, String(attempts));
  if (attempts === 1 || mode.endsWith('always')) {
    writeFileSync(process.env.MLL_JUDGE_ENVIRONMENT, '端口被占了');
    writeFileSync(report, junit('<testcase name="要求一"><failure message="连错了"/></testcase>'));
    process.exit(1);
  }
  writeFileSync(report, junit('<testcase name="要求一"/>'));
  process.exit(0);
}
if (mode === 'environment') {
  writeFileSync(
    report,
    JSON.stringify({ results: [], environment: '依赖下载失败\n检查网络后重试' }),
  );
  process.exit(1);
}
if (mode === 'prepare') {
  // 下载依赖用的时间比判题限时长，之后很快判完
  writeFileSync(process.env.LESSON_PREPARE_FILE, '正在下载依赖');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  rmSync(process.env.LESSON_PREPARE_FILE);
  writeFileSync(report, JSON.stringify({ results: [{ name: '要求一', passed: true }] }));
  process.exit(0);
}
if (mode.startsWith('not-run')) {
  // 第二条没有跑到：测试进程中途结束了。冒号后面是测试工具的输出
  const notRun = { skipped: true, message: '测试进程没有跑到这一条', actual: '退出码是 1' };
  writeFileSync(
    report,
    JSON.stringify({
      results: [
        { name: '要求一', passed: true },
        { name: '要求二', passed: false, ...notRun },
      ],
    }),
  );
  console.log(mode.slice('not-run:'.length));
  process.exit(1);
}
if (mode === 'killed') {
  console.error("process didn't exit successfully: (signal: 9, SIGKILL: kill)");
  process.exit(1);
}
if (mode === 'crash') {
  console.error('SyntaxError: boom');
  process.exit(1);
}
if (mode === 'linger') {
  // 用例都跑完、报告也写好了，进程却不退出（如测试里留下了没关掉的定时器）
  writeFileSync(report, junit('<testcase name="要求一"/><testcase name="要求二"/>'));
  setInterval(() => {}, 1000);
}
if (mode === 'noisy-crash') {
  // 输出很多行、最后一行才是关键报错，然后立刻退出：验证输出不会丢尾
  for (let index = 0; index < 2000; index += 1) process.stdout.write(`第 ${index} 行输出\n`);
  process.stderr.write('最后一行：关键报错\n');
  process.exit(1);
}
if (mode === 'hang') {
  // 再起一个孙进程并记下它的 pid，验证超时后整棵进程树都被结束
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  });
  writeFileSync(join(target, 'grandchild.pid'), String(grandchild.pid));
  setInterval(() => {}, 1000);
}
