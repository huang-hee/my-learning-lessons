import { CurriculumError, loadCurriculum } from '@mll/curriculum/node';
import { runCli } from './app.ts';
import { consoleOutput, REPO_ROOT, type CliContext } from './context.ts';
import { ExitCode } from './exit-codes.ts';
import { killAll, killAllSync, markInterrupted } from './process.ts';

/**
 * 命令行入口：处理 Ctrl+C 和终止信号，保证示例、判题、模拟模型的子进程都被结束，不留下占着端口的进程。
 */
async function main(): Promise<void> {
  let ctx: CliContext;
  try {
    ctx = {
      repoRoot: REPO_ROOT,
      curriculum: loadCurriculum(),
      out: consoleOutput,
      env: process.env,
    };
  } catch (error) {
    if (error instanceof CurriculumError) {
      consoleOutput.error(error.message);
      process.exitCode = ExitCode.environment;
      return;
    }
    throw error;
  }

  let interrupted = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (interrupted) return;
    interrupted = true;
    markInterrupted();
    consoleOutput.error(`\n收到 ${signal}，正在结束子进程……`);
    void killAll().finally(() => process.exit(ExitCode.interrupted));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal);
  process.on('exit', killAllSync);

  try {
    process.exitCode = await runCli(process.argv.slice(2), ctx);
  } finally {
    await killAll();
  }
}

await main();
