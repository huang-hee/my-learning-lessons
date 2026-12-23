// 示例：在 notes 目录构建，再用 java -jar 运行两个子命令。找不到能运行的 jar 时说明原因。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log('第 1 幕：mvn package');
// Windows 上 mvn 是 .cmd 文件，要经过 shell 才能启动
run('mvn', ['-q', '-DskipTests', 'package'], { shell: process.platform === 'win32' });

const jars = ['notes-cli/target', 'target']
  .filter((dir) => existsSync(dir))
  .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)))
  .filter((path) => path.endsWith('.jar') && !path.includes('original-'));
if (jars.length === 0) {
  console.log('target 里没有 jar，先看上面的构建输出');
  process.exit(1);
}
console.log(`得到 ${jars[0]}`);

console.log('第 2 幕：java -jar … prompt');
run('java', ['-jar', jars[0], 'prompt', 'data/notes.txt', '住宿能报多少？']);

console.log('第 3 幕：java -jar … export');
run('java', ['-jar', jars[0], 'export', 'data/notes.txt']);
