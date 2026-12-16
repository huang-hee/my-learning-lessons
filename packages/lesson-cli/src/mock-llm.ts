import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError, ExitCode } from './exit-codes.ts';
import { findFreePort, isPortInUse } from './ports.ts';
import { OutputTail, spawnManaged, type ManagedProcess } from './process.ts';

export const DEFAULT_MOCK_LLM_PORT = 4010;
const READY_TIMEOUT_MS = 20_000;

export interface MockLlmHandle {
  /** 注入给示例的环境变量：LLM_BASE_URL 等 */
  env: Record<string, string>;
  /** 给学习者看的说明 */
  notes: string[];
  stop(): Promise<void>;
}

/**
 * 为示例准备模型服务。
 * - 学习者自己设置了 LLM_BASE_URL：说明要用真实模型，不启动模拟模型，原样沿用。
 * - 否则通过仓库根的 `pnpm mock-llm` 启动模拟模型，等 /healthz 就绪后返回；命令结束时由调用方 stop。
 *   注入 LLM_BASE_URL 的同时注入 LESSON_MOCK_LLM=1，示例据此知道连的是模拟模型（端口被占用时会换）。
 */
export async function startMockLlm(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
): Promise<MockLlmHandle> {
  if (env['LLM_BASE_URL'] !== undefined && env['LLM_BASE_URL'] !== '') {
    return {
      env: {},
      notes: [
        `使用环境变量 LLM_BASE_URL 指向的模型服务：${env['LLM_BASE_URL']}`,
        '  想切回模拟模型：去掉 LLM_BASE_URL 这个环境变量后重新运行。',
      ],
      stop: async () => {},
    };
  }

  assertMockLlmAvailable(repoRoot);

  const notes: string[] = [];
  const portText = env['MOCK_LLM_PORT'] ?? String(DEFAULT_MOCK_LLM_PORT);
  const wanted = Number(portText);
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > 65535) {
    throw new CliError(
      `环境变量 MOCK_LLM_PORT 应为 1～65535 的整数，实际为「${portText}」。改正或去掉它后重试。`,
      ExitCode.environment,
    );
  }
  let port = wanted;
  if (await isPortInUse(wanted)) {
    // 模拟模型的地址通过环境变量注入，换个端口对示例没有影响，所以自动换而不是报错
    port = await findFreePort();
    notes.push(`模拟模型的默认端口 ${wanted} 被占用，这次改用 ${port}。`);
  }

  const tail = new OutputTail(64 * 1024);
  const server = spawnManaged(['pnpm', '--silent', 'run', 'mock-llm'], {
    cwd: repoRoot,
    env: { ...env, MOCK_LLM_PORT: String(port) },
    output: 'pipe',
  });
  server.child.stdout?.on('data', (chunk: Buffer) => tail.push(chunk));
  server.child.stderr?.on('data', (chunk: Buffer) => tail.push(chunk));

  const baseUrl = `http://127.0.0.1:${port}`;
  const ready = await waitUntilReady(`${baseUrl}/healthz`, server);
  if (!ready) {
    await server.kill();
    const output = tail.toString().trim();
    throw new CliError(
      [
        `模拟模型没有在 ${READY_TIMEOUT_MS / 1000} 秒内就绪（${baseUrl}/healthz）。`,
        '  可以单独运行 pnpm mock-llm 看看报错。',
        ...(output === ''
          ? []
          : ['  模拟模型的输出：', ...output.split('\n').map((line) => `    ${line}`)]),
      ].join('\n'),
      ExitCode.environment,
    );
  }

  notes.push(`模拟模型已启动：${baseUrl}（示例结束时自动关闭）`);
  return {
    env: {
      LLM_BASE_URL: `${baseUrl}/v1`,
      LLM_MODEL: env['LLM_MODEL'] ?? 'mock',
      // 明确告诉示例：这个地址是课程命令启动的模拟模型。端口可能被换掉，示例不能靠端口判断
      LESSON_MOCK_LLM: '1',
    },
    notes,
    stop: () => server.kill(),
  };
}

function assertMockLlmAvailable(repoRoot: string): void {
  if (
    !hasMockLlmScript(join(repoRoot, 'package.json')) ||
    !existsSync(join(repoRoot, 'packages', 'mock-llm'))
  ) {
    throw new CliError(
      '这个示例需要模拟模型服务，但仓库里还没有（packages/mock-llm 或根目录的 mock-llm 脚本不存在）。',
      ExitCode.environment,
    );
  }
}

function hasMockLlmScript(manifest: string): boolean {
  try {
    const { scripts } = JSON.parse(readFileSync(manifest, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    return typeof scripts?.['mock-llm'] === 'string';
  } catch {
    return false;
  }
}

async function waitUntilReady(url: string, server: ManagedProcess): Promise<boolean> {
  let exited = false;
  void server.exited.then(() => {
    exited = true;
  });
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline && !exited) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return true;
    } catch {
      // 还没开始监听，稍后重试
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}
