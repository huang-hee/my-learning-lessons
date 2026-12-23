import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

/** 课程目录里没有装这个命令 */
export class MissingBinError extends Error {}

/**
 * lesson.json 里的 `pnpm exec <命令>` 换成课程目录 node_modules/.bin 里的可执行文件，其他命令原样返回。
 * 真的交给 pnpm 的话，它发现依赖和清单对不上时会先自动安装：判题中途联网，还可能换掉依赖。
 */
export function withoutPnpmExec(command: readonly string[], lessonDir: string): readonly string[] {
  const [tool, action, name, ...args] = command;
  if (tool !== 'pnpm' || action !== 'exec' || name === undefined) return command;
  const file = join(binDir(lessonDir), name);
  if (!existsSync(file)) {
    throw new MissingBinError(
      `课程依赖不完整：没有 ${file}。\n在仓库根目录运行 pnpm install，装好后重新运行。`,
    );
  }
  return [file, ...args];
}

/** 和 pnpm exec 一样，让命令里再启动的工具也能在课程目录的 node_modules/.bin 里找到 */
export function withLessonBin(env: NodeJS.ProcessEnv, lessonDir: string): NodeJS.ProcessEnv {
  const bin = binDir(lessonDir);
  if (!existsSync(bin)) return env;
  // Windows 上叫 Path，而且展开成普通对象后区分大小写：沿用原来的名字，不另加一个
  const key = Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
  const current = env[key];
  return { ...env, [key]: current ? `${bin}${delimiter}${current}` : bin };
}

const binDir = (lessonDir: string) => join(lessonDir, 'node_modules', '.bin');
