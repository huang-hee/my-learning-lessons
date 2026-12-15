// 假的判题命令：按被测目录里 mode.txt 的内容模拟各种结果，用来测 lesson-cli 的判题流程
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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
