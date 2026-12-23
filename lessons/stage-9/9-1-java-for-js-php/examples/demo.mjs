// 编译练习或参考答案的源码，运行其中的 Main。用法：node demo.mjs <练习目录>
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const source = resolve(process.argv[2], 'src/main/java');
const out = mkdtempSync(join(tmpdir(), 'mll-demo-'));

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) console.error(`没能运行 ${command}：${result.error.message}`);
  return result.status ?? 1;
}

try {
  const files = globSync('**/*.java', { cwd: source }).map((file) => join(source, file));
  const compiled = run('javac', ['-encoding', 'UTF-8', '-d', out, ...files]);
  process.exitCode =
    compiled === 0
      ? run('java', ['-Dstdout.encoding=UTF-8', '-cp', out, 'com.mll.transcript.Main'])
      : compiled;
} finally {
  rmSync(out, { recursive: true, force: true });
}
