import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'cross-spawn';
import type { Tool } from './lesson-json.ts';

export interface ToolSpec {
  label: string;
  /** 依次尝试的命令，第一个能运行的算数；Windows 上 Python 常叫 python 而不是 python3 */
  candidates: readonly (readonly string[])[];
  installUrl: string;
  /** 最低版本，不写表示只检查有没有 */
  minVersion?: string;
}

export const TOOL_SPECS: Record<Tool, ToolSpec> = {
  node: {
    label: 'Node.js',
    candidates: [['node', '--version']],
    installUrl: 'https://nodejs.org/en/download',
  },
  pnpm: {
    label: 'pnpm',
    candidates: [['pnpm', '--version']],
    installUrl: 'https://pnpm.io/installation',
  },
  python: {
    label: 'Python',
    candidates: [
      ['python3', '--version'],
      ['python', '--version'],
    ],
    installUrl: 'https://www.python.org/downloads/',
  },
  uv: {
    label: 'uv',
    candidates: [['uv', '--version']],
    installUrl: 'https://docs.astral.sh/uv/getting-started/installation/',
  },
  java: {
    label: 'Java（JDK）',
    candidates: [['java', '-version']],
    installUrl: 'https://adoptium.net/temurin/releases/?version=21',
    minVersion: '21.0',
  },
  maven: {
    label: 'Maven',
    candidates: [['mvn', '-v']],
    installUrl: 'https://maven.apache.org/install.html',
    // 课程用的编译和测试插件要求的最低版本
    minVersion: '3.6.3',
  },
  rust: {
    label: 'Rust（cargo）',
    candidates: [['cargo', '--version']],
    installUrl: 'https://www.rust-lang.org/tools/install',
  },
  go: {
    label: 'Go',
    candidates: [['go', 'version']],
    installUrl: 'https://go.dev/doc/install',
    minVersion: '1.23',
  },
};

export interface ToolCheck {
  tool: Tool;
  label: string;
  installUrl: string;
  ok: boolean;
  version?: string;
  /** 不通过的原因：没找到，或版本太低 */
  problem?: string;
  /** 通过但值得提醒的情况，如系统 Python 版本低、但 uv 会用另一个满足要求的版本 */
  warning?: string;
}

/** 从命令输出里取第一个形如 1.2.3 的版本号。java -version 输出在 stderr，所以两路都看。 */
export function extractVersion(output: string): string | undefined {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1];
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export interface CheckToolOptions {
  env?: NodeJS.ProcessEnv;
  /** 覆盖最低版本，如 Node 的要求来自根 package.json 的 engines */
  minVersions?: Partial<Record<Tool, string>>;
  /** Python 课程目录：用 uv 按它的 pyproject.toml 查找可用的 Python */
  pythonProject?: string;
}

/** 从 pyproject.toml 的 requires-python 里取最低版本，如 `>=3.12` → `3.12`。 */
export function requiredPythonVersion(projectDir: string): string | undefined {
  try {
    const text = readFileSync(join(projectDir, 'pyproject.toml'), 'utf8');
    const spec = /^\s*requires-python\s*=\s*["']([^"']+)["']/m.exec(text)?.[1];
    return spec === undefined ? undefined : />=\s*(\d+(?:\.\d+)*)/.exec(spec)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * Python 课实际由 `uv run` 运行，用的是 uv 按 requires-python 选出（必要时自动下载）的解释器，
 * 不一定是 PATH 上的 python3。所以有 uv 时问 uv；系统 python3 版本低只提醒，不拦截。
 */
function checkPython(options: CheckToolOptions): ToolCheck {
  const spec = TOOL_SPECS.python;
  const base = { tool: 'python' as const, label: spec.label, installUrl: spec.installUrl };
  const minVersion =
    options.minVersions?.python ??
    (options.pythonProject === undefined
      ? undefined
      : requiredPythonVersion(options.pythonProject));

  if (options.pythonProject !== undefined) {
    // uv run 从 UV_PYTHON 读请求；uv python find 只认位置参数。
    const env = options.env ?? process.env;
    const request = env['UV_PYTHON'];
    const args = ['python', 'find', '--project', options.pythonProject, '--show-version'];
    if (request) args.push('--', request);
    const found = spawnSync('uv', args, {
      env,
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
    });
    if (found.error === undefined && found.status === 0) {
      const version = found.stdout.trim();
      const number = extractVersion(version);
      if (
        minVersion !== undefined &&
        number !== undefined &&
        compareVersions(number, minVersion) < 0
      ) {
        return {
          ...base,
          ok: false,
          version,
          problem: `版本 ${version} 太低，需要 ${minVersion} 或更高`,
        };
      }
      return { ...base, ok: true, version };
    }
    const hasUv = spawnSync('uv', ['--version'], { env, timeout: 15_000, windowsHide: true });
    if (hasUv.error === undefined && hasUv.status === 0) {
      const want = minVersion === undefined ? '' : ` ${minVersion} 或更高版本的`;
      return {
        ...base,
        ok: true,
        warning: request
          ? 'uv 尚未找到 UV_PYTHON 指定的解释器，运行时会按这个设置查找或下载'
          : `本机还没有${want} Python，第一次运行时 uv 会自动下载`,
      };
    }
  }

  const system = checkTool('python', {
    ...(options.env === undefined ? {} : { env: options.env }),
    minVersions: minVersion === undefined ? {} : { python: minVersion },
  });
  return system;
}

export function checkTool(tool: Tool, options: CheckToolOptions = {}): ToolCheck {
  if (tool === 'python' && options.pythonProject !== undefined) return checkPython(options);
  if (tool === 'node') return checkRunningNode(options.minVersions?.node);
  if (tool === 'java') return checkJava(options);
  const spec = TOOL_SPECS[tool];
  const minVersion = options.minVersions?.[tool] ?? spec.minVersion;
  const base = { tool, label: spec.label, installUrl: spec.installUrl };

  for (const [file, ...args] of spec.candidates) {
    const result = spawnSync(file!, args, {
      env: options.env,
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true,
    });
    if (result.error !== undefined || result.status !== 0) continue;
    const version = extractVersion(`${result.stdout}\n${result.stderr}`);
    if (
      minVersion !== undefined &&
      version !== undefined &&
      compareVersions(version, minVersion) < 0
    ) {
      return {
        ...base,
        ok: false,
        version,
        problem: `版本 ${version} 太低，需要 ${minVersion} 或更高`,
      };
    }
    return { ...base, ok: true, version };
  }
  return { ...base, ok: false, problem: '没有找到' };
}

/** 命令就是用当前这个 Node 运行的，检查它本身，而不是 PATH 上找到的另一个 node。 */
function checkRunningNode(minVersion: string | undefined): ToolCheck {
  const spec = TOOL_SPECS.node;
  const version = process.versions.node;
  const base = { tool: 'node' as const, label: spec.label, installUrl: spec.installUrl, version };
  if (minVersion !== undefined && compareVersions(version, minVersion) < 0) {
    return { ...base, ok: false, problem: `版本 ${version} 太低，需要 ${minVersion} 或更高` };
  }
  return { ...base, ok: true };
}

/** Java 课程需要完整 JDK：java 能启动不代表 javac 已安装。 */
function checkJava(options: CheckToolOptions): ToolCheck {
  const spec = TOOL_SPECS.java;
  const base = { tool: 'java' as const, label: spec.label, installUrl: spec.installUrl };
  const java = spawnSync('java', ['-version'], {
    env: options.env,
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
  if (java.error !== undefined || java.status !== 0) {
    return { ...base, ok: false, problem: '没有找到 java' };
  }
  const minVersion = options.minVersions?.java ?? spec.minVersion;
  const javaVersion = extractVersion(`${java.stdout}\n${java.stderr}`);
  if (
    minVersion !== undefined &&
    javaVersion !== undefined &&
    compareVersions(javaVersion, minVersion) < 0
  ) {
    return {
      ...base,
      ok: false,
      version: javaVersion,
      problem: `版本 ${javaVersion} 太低，需要 ${minVersion} 或更高`,
    };
  }
  const javac = spawnSync('javac', ['--version'], {
    env: options.env,
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
  if (javac.error !== undefined || javac.status !== 0) {
    return { ...base, ok: false, version: javaVersion, problem: '没有找到 javac，需要安装 JDK' };
  }
  const javacVersion = extractVersion(`${javac.stdout}\n${javac.stderr}`);
  if (
    minVersion !== undefined &&
    javacVersion !== undefined &&
    compareVersions(javacVersion, minVersion) < 0
  ) {
    return {
      ...base,
      ok: false,
      version: javacVersion,
      problem: `javac 版本 ${javacVersion} 太低，需要 ${minVersion} 或更高`,
    };
  }
  return { ...base, ok: true, version: javaVersion };
}

/** 把检查结果写成给学习者看的几行；缺的工具附官方安装链接。 */
export function formatToolChecks(checks: readonly ToolCheck[]): string[] {
  return checks.map((check) => {
    if (!check.ok) return `  ✗ ${check.label}：${check.problem}。安装方法：${check.installUrl}`;
    const line = `  ✓ ${check.label} ${check.version ?? ''}`.trimEnd();
    return check.warning === undefined ? line : `${line}（${check.warning}）`;
  });
}
