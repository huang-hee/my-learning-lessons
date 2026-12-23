import { MissingBinError } from './command.ts';
import { CliError } from './exit-codes.ts';
import { startLessonCommand } from './lesson-command.ts';
import type { LessonJson } from './lesson-json.ts';
import type { LessonLocation } from './lessons.ts';
import { startMockLlm } from './mock-llm.ts';
import { findFreePort } from './ports.ts';
import { isInterrupted, OutputTail } from './process.ts';

const DEFAULT_SMOKE_TIMEOUT_MS = 60_000;

export interface SmokeResult {
  /** lesson.json 里写的命令 */
  command: string;
  /** 没有按约定完成的原因；正常时没有 */
  problem?: string;
  output: string;
}

type Smoke = NonNullable<LessonJson['smoke']>[number];
type SmokeCommand = Smoke & { command: readonly string[] };

/** 在参考答案上依次运行 lesson.json 的 smoke 声明的命令，核对退出码和输出。 */
export async function runSmoke(
  repoRoot: string,
  location: LessonLocation,
  env: NodeJS.ProcessEnv,
): Promise<SmokeResult[]> {
  const { smoke = [], demo } = location.meta;
  const results: SmokeResult[] = [];
  for (const item of smoke) {
    if (isInterrupted()) break;
    const spec =
      item.command === 'demo'
        ? { ...item, command: demo.command, cwd: demo.cwd, needsMockLlm: demo.needsMockLlm }
        : { ...item, command: item.command };
    results.push({
      command: spec.command.join(' '),
      ...(await runOne(repoRoot, location, spec, env)),
    });
  }
  return results;
}

async function runOne(
  repoRoot: string,
  location: LessonLocation,
  spec: SmokeCommand,
  env: NodeJS.ProcessEnv,
): Promise<Omit<SmokeResult, 'command'>> {
  const { exitCode = 0, timeoutMs = DEFAULT_SMOKE_TIMEOUT_MS } = spec;
  // 只连模拟模型：终端里设的真实模型地址和密钥不带进检查
  const base = withoutLlmSettings(env);
  let mock: Awaited<ReturnType<typeof startMockLlm>> | undefined;
  let running: ReturnType<typeof startLessonCommand> | undefined;
  let timer: NodeJS.Timeout | undefined;
  const tail = new OutputTail(64 * 1024);
  try {
    if (spec.needsMockLlm === true) {
      // 几节课并行检查，各用各的端口
      mock = await startMockLlm(repoRoot, {
        ...base,
        MOCK_LLM_PORT: String(await findFreePort()),
      });
    }
    running = startLessonCommand(location, spec, {
      targetDir: location.solutionDir,
      env: {
        ...base,
        ...mock?.env,
        // 和判题一样，终端里给自己的 pytest 设的参数和插件不带进来
        PYTEST_ADDOPTS: undefined,
        PYTEST_PLUGINS: undefined,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
      },
      output: 'pipe',
    });
    const { child } = running;
    child.child.stdout?.on('data', (chunk: Buffer) => tail.push(chunk));
    child.child.stderr?.on('data', (chunk: Buffer) => tail.push(chunk));
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    });
    const exit = await Promise.race([child.exited, late]);
    // 超时的先结束掉，再取它最后的输出
    if (exit === undefined) await child.kill();
    const output = tail.toString();
    const missing = spec.output?.filter((part) => !output.includes(part)) ?? [];
    const problem =
      exit === undefined
        ? `超过 ${timeoutMs / 1000} 秒没有结束`
        : exit.error !== undefined
          ? `无法启动：${exit.error.message}`
          : exit.code !== exitCode
            ? `退出码是 ${exit.code ?? exit.signal}，应为 ${exitCode}`
            : missing.length > 0
              ? `输出里没有${missing.map((part) => `「${part}」`).join('、')}`
              : undefined;
    return { ...(problem === undefined ? {} : { problem }), output };
  } catch (error) {
    if (!(error instanceof MissingBinError || error instanceof CliError)) throw error;
    return { problem: error.message, output: tail.toString() };
  } finally {
    clearTimeout(timer);
    await running?.stop();
    await mock?.stop();
  }
}

function withoutLlmSettings(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('LLM_')));
}
