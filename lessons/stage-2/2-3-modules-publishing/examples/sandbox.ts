// 示例共用：在临时目录里按给定内容写一组文件，用真实的 Node 子进程运行，结束后删掉临时目录。
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export interface Sandbox {
  dir: string;
  /** 在临时目录里运行 node，返回标准输出和标准错误（去掉末尾空行） */
  node(args: readonly string[]): { stdout: string; stderr: string };
  write(files: Record<string, string>): void;
  remove(): void;
}

export function sandbox(files: Record<string, string>): Sandbox {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lesson-2-3-example-')));
  const box: Sandbox = {
    dir,
    write(more) {
      for (const [name, content] of Object.entries(more)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), content);
      }
    },
    node(args) {
      const result = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
      return { stdout: result.stdout.trimEnd(), stderr: result.stderr.trimEnd() };
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
  box.write(files);
  return box;
}

export function indent(text: string): string {
  return text
    .split('\n')
    .map((line) => `   ${line}`)
    .join('\n');
}

/** 按显示宽度补空格：中文算两格 */
export function pad(text: string, width: number): string {
  const length = [...text].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x7f ? 2 : 1), 0);
  return text + ' '.repeat(Math.max(1, width - length));
}
