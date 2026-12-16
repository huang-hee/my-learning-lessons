// 参数拼进命令行交给 shell，用户输入里的分号就成了「再执行一条命令」。这里只演示多输出一行字，没有任何破坏。
// 在 macOS、Linux 的课程目录 lessons/stage-2/2-17-workers-processes 下运行：node examples/shell-injection.ts

import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';

// region injection
const title = '周报; echo 这一行是被注入的命令输出的';

// 错误：拼成一行字符串交给 shell，分号后面被当成了第二条命令
const viaShell = await promisify(exec)(`echo 标题：${title}`);
console.log('exec（经过 shell）：');
console.log(viaShell.stdout.trimEnd());

// 正确：参数单独传，不经过 shell，分号只是普通字符
const direct = await promisify(execFile)('echo', ['标题：', title]);
console.log('execFile（不经过 shell）：');
console.log(direct.stdout.trimEnd());
// endregion injection
