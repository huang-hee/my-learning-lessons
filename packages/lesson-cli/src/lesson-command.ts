import { withLessonBin, withoutPnpmExec } from './command.ts';
import type { LessonLocation } from './lessons.ts';
import { withLocalNoProxy } from './no-proxy.ts';
import { fillPlaceholders } from './placeholders.ts';
import { spawnManaged, type ManagedProcess } from './process.ts';
import { isolatedPythonBytecode } from './python-bytecode.ts';
import { claimTempDir, releaseTempDir } from './temp-dir.ts';

export interface LessonCommandOptions {
  /** 被测代码目录，也是默认的工作目录 */
  targetDir: string;
  env: NodeJS.ProcessEnv;
  port?: number;
  output: 'inherit' | 'pipe';
}

/** 启动 lesson.json 里的示例或冒烟命令。stop 结束整棵进程树，并删掉临时目录。 */
export function startLessonCommand(
  location: LessonLocation,
  { command, cwd = '{target}' }: { command: readonly string[]; cwd?: string | undefined },
  { targetDir, env, port, output }: LessonCommandOptions,
): { child: ManagedProcess; stop(): Promise<void> } {
  const { lessonDir } = location;
  const values = {
    lesson: lessonDir,
    target: targetDir,
    tests: location.testsDir,
    ...(port === undefined ? {} : { port }),
  };
  const [dir = targetDir] = fillPlaceholders([cwd], values);
  const file = withoutPnpmExec(fillPlaceholders(command, values), lessonDir);
  const bytecodeDir =
    location.meta.language === 'python' ? claimTempDir('lesson-demo-') : undefined;
  const child = spawnManaged(file, {
    cwd: dir,
    env: {
      ...withLocalNoProxy(withLessonBin(env, lessonDir)),
      ...(bytecodeDir === undefined ? {} : isolatedPythonBytecode(bytecodeDir)),
      LESSON_TARGET: targetDir,
      ...(port === undefined ? {} : { PORT: String(port) }),
    },
    output,
  });
  return {
    child,
    async stop() {
      await child.kill();
      if (bytecodeDir !== undefined) releaseTempDir(bytecodeDir);
    },
  };
}
