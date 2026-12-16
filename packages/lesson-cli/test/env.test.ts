import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCurriculum } from '@mll/curriculum/node';
import { afterEach, describe, expect, it } from 'vitest';
import { nodeVersionProblem } from '../bin/node-version.mjs';
import { GENERATED_MARKER, prepareEditorEnv, setVscodeInterpreter } from '../src/editor-env.ts';
import { CliError } from '../src/exit-codes.ts';
import { validateLessonJson } from '../src/lesson-json.ts';
import { locateLesson, type LessonLocation } from '../src/lessons.ts';
import { startMockLlm } from '../src/mock-llm.ts';
import { checkTool, requiredPythonVersion } from '../src/toolchain.ts';
import { baseLessonJson, realRepoRoot } from './helpers.ts';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = 'lesson-env-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

/** 真实的 1.7 课程，但 workspace 放在临时目录里，不碰仓库的 workspace/。 */
function real17(workspaceDir: string): LessonLocation {
  const location = locateLesson(realRepoRoot, loadCurriculum(), '1.7');
  return { ...location, workspaceDir };
}

describe('编辑器环境（TypeScript）', () => {
  it('start 之后在 workspace 里跑 tsc 没有类型错误', () => {
    const workspace = join(tempDir(), '1.7');
    const location = real17(workspace);
    cpSync(location.starterDir, workspace, { recursive: true });
    expect(prepareEditorEnv(location, realRepoRoot)).toEqual({ notes: [], ready: true });
    const tsc = join(location.lessonDir, 'node_modules/typescript/bin/tsc');
    const result = spawnSync(process.execPath, [tsc, '-p', workspace], { encoding: 'utf8' });
    expect(result.stdout + result.stderr).toBe('');
    expect(result.status).toBe(0);
  }, 60_000);

  it('保留学习者自己的 tsconfig 和真实的 node_modules 目录，只说明', () => {
    const workspace = join(tempDir(), '1.7');
    mkdirSync(join(workspace, 'node_modules'), { recursive: true });
    writeFileSync(join(workspace, 'tsconfig.json'), '{ "compilerOptions": {} }\n');
    const { notes } = prepareEditorEnv(real17(workspace), realRepoRoot);
    expect(notes.join('\n')).toContain('没有改成指向课程依赖的链接');
    expect(notes.join('\n')).toContain('保留了 workspace 里已有的 tsconfig.json');
    expect(lstatSync(join(workspace, 'node_modules')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(workspace, 'tsconfig.json'), 'utf8')).toBe(
      '{ "compilerOptions": {} }\n',
    );
  });

  it('指向别处的有效链接保留不动，链接那头的文件也不碰', () => {
    const base = tempDir();
    const workspace = join(base, '1.7');
    const elsewhere = join(base, 'elsewhere');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'keep.txt'), '别删我');
    symlinkSync(elsewhere, join(workspace, 'node_modules'), 'dir');
    const { notes } = prepareEditorEnv(real17(workspace), realRepoRoot);
    expect(notes.join('\n')).toContain('指向别处');
    expect(readFileSync(join(elsewhere, 'keep.txt'), 'utf8')).toBe('别删我');
    expect(realpathSync(join(workspace, 'node_modules'))).toBe(realpathSync(elsewhere));
  });

  it('失效的链接只删除链接本身，换成指向课程依赖的链接', () => {
    const base = tempDir();
    const workspace = join(base, '1.7');
    mkdirSync(workspace, { recursive: true });
    symlinkSync(join(base, 'gone'), join(workspace, 'node_modules'), 'dir');
    prepareEditorEnv(real17(workspace), realRepoRoot);
    expect(existsSync(join(workspace, 'node_modules/react'))).toBe(true);
    expect(
      readFileSync(join(workspace, 'tsconfig.json'), 'utf8').startsWith(GENERATED_MARKER),
    ).toBe(true);
  });

  it('起始代码自带 tsconfig.json、学习者没改过时，不提示让它 extends 课程配置；改过才提示', () => {
    const base = tempDir();
    const starterDir = join(base, 'starter');
    const workspace = join(base, 'workspace');
    mkdirSync(starterDir);
    mkdirSync(workspace);
    const own = '{ "compilerOptions": { "strict": true } }\n';
    writeFileSync(join(starterDir, 'tsconfig.json'), own);
    writeFileSync(join(workspace, 'tsconfig.json'), own);
    const location = { ...real17(workspace), starterDir };
    expect(prepareEditorEnv(location, realRepoRoot).notes.join('\n')).not.toContain('extends');
    writeFileSync(join(workspace, 'tsconfig.json'), '{ "compilerOptions": {} }\n');
    expect(prepareEditorEnv(location, realRepoRoot).notes.join('\n')).toContain('extends');
  });

  it('生成的 tsconfig 被改过（哪怕还留着生成标记）时不重写；和要生成的一样时不提示', () => {
    const workspace = join(tempDir(), '1.7');
    mkdirSync(workspace, { recursive: true });
    expect(prepareEditorEnv(real17(workspace), realRepoRoot).notes).toEqual([]);
    const file = join(workspace, 'tsconfig.json');
    const edited = readFileSync(file, 'utf8').replace(
      '"include"',
      '"compilerOptions": { "strict": false },\n  "include"',
    );
    writeFileSync(file, edited);
    const { notes } = prepareEditorEnv(real17(workspace), realRepoRoot);
    expect(notes.join('\n')).toContain('保留了 workspace 里已有的 tsconfig.json');
    expect(readFileSync(file, 'utf8')).toBe(edited);
  });
});

describe('编辑器环境（Python 的虚拟环境）', () => {
  it('虚拟环境没装好（如断网、没有 uv）时返回没就绪，不写编辑器设置，也不说已自动选好', () => {
    const workspace = join(tempDir(), '3.9');
    mkdirSync(workspace);
    const location = {
      ...locateLesson(realRepoRoot, loadCurriculum(), '3.9'),
      workspaceDir: workspace,
    };
    const path = process.env.PATH;
    process.env.PATH = '';
    try {
      const env = prepareEditorEnv(location, realRepoRoot);
      expect(env.ready).toBe(false);
      expect(env.notes.join('\n')).toContain('没能准备课程的虚拟环境');
      expect(env.notes.join('\n')).not.toContain('已自动选好');
      expect(existsSync(join(workspace, '.vscode/settings.json'))).toBe(false);
    } finally {
      process.env.PATH = path;
    }
  });
});

describe('编辑器环境（Python 的 VS Code 设置）', () => {
  function settingsFile(content: string | undefined): { dir: string; file: string } {
    const dir = tempDir();
    const file = join(dir, '.vscode/settings.json');
    if (content !== undefined) {
      mkdirSync(join(dir, '.vscode'));
      writeFileSync(file, content);
    }
    return { dir, file };
  }

  it.each([
    ['带注释', '{\n  // 我的设置\n  "editor.tabSize": 4\n}\n', '带注释或格式不对'],
    ['内容是 null', 'null\n', '不是设置对象'],
    ['内容是数组', '[]\n', '不是设置对象'],
    ['已经设了别的解释器', '{ "python.defaultInterpreterPath": "/my/python" }\n', '别的解释器'],
  ])('%s时不写入，返回原因', (_name, content, reason) => {
    const { dir, file } = settingsFile(content);
    const result = setVscodeInterpreter(dir, '/lesson/.venv/bin/python');
    expect(result.written).toBe(false);
    expect(result.written ? '' : result.reason).toContain(reason);
    expect(readFileSync(file, 'utf8')).toBe(content);
  });

  it('普通对象只改解释器这一项，其余设置保留；没有文件时新建', () => {
    const { dir, file } = settingsFile('{ "editor.tabSize": 4 }\n');
    expect(setVscodeInterpreter(dir, '/py').written).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      'editor.tabSize': 4,
      'python.defaultInterpreterPath': '/py',
    });
    const empty = settingsFile(undefined);
    expect(setVscodeInterpreter(empty.dir, '/py').written).toBe(true);
  });
});

describe('工具链', () => {
  it('Node 低于 engines 要求时给出需要的版本和下载链接', () => {
    expect(nodeVersionProblem('22.23.3', '>=24.15')).toContain('需要 >=24.15');
    expect(nodeVersionProblem('22.23.3', '>=24.15')).toContain('https://nodejs.org/en/download');
    expect(nodeVersionProblem('24.15.0', '>=24.15')).toBeNull();
    expect(nodeVersionProblem('26.0.0', '>=24.15')).toBeNull();
  });

  it('Python 的版本要求从课程的 pyproject.toml 读', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'pyproject.toml'), '[project]\nrequires-python = ">=3.13,<4"\n');
    expect(requiredPythonVersion(dir)).toBe('3.13');
  });

  it('有 uv 时按课程要求问 uv；本机没有满足要求的 Python 只提醒，不拦截', () => {
    const uv = spawnSync('uv', ['--version']);
    if (uv.error !== undefined) return; // 本机没有 uv 时跳过这条
    const dir = tempDir();
    writeFileSync(
      join(dir, 'pyproject.toml'),
      '[project]\nname = "x"\nversion = "0"\nrequires-python = ">=99"\n',
    );
    const check = checkTool('python', { pythonProject: dir });
    expect(check.ok).toBe(true);
    expect(check.warning).toContain('uv 会自动下载');
  });
});

describe('lesson.json 的 steps', () => {
  it('每一步写目录和满足的条数；后一步不能比前一步少，目录不能跑出课程目录', () => {
    const ok = { ...baseLessonJson(), steps: [{ dir: 'examples/steps/step1', passed: 2 }] };
    expect(validateLessonJson(ok).ok).toBe(true);
    const bad = {
      ...baseLessonJson(),
      steps: [
        { dir: 'examples/steps/step1', passed: 3 },
        { dir: '../outside', passed: 2 },
      ],
    };
    const result = validateLessonJson(bad);
    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual([
      'steps.1.dir',
      'steps.1.passed',
    ]);
  });
});

describe('模拟模型', () => {
  let blocker: Server | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => (blocker ? blocker.close(() => resolve()) : resolve()));
    blocker = undefined;
  });

  it('默认端口被占用时自动换一个空闲端口，并注入新的地址', async () => {
    blocker = createServer();
    await new Promise<void>((resolve) => blocker!.listen(0, '127.0.0.1', resolve));
    const address = blocker.address();
    const busy = typeof address === 'object' && address !== null ? address.port : 0;

    // 一个最小的「仓库」：mock-llm 脚本只回应 /healthz
    const repo = tempDir();
    mkdirSync(join(repo, 'packages/mock-llm'), { recursive: true });
    writeFileSync(
      join(repo, 'mock.mjs'),
      "import { createServer } from 'node:http';\n" +
        "createServer((req, res) => res.end('ok')).listen(Number(process.env.MOCK_LLM_PORT), '127.0.0.1');\n",
    );
    writeFileSync(
      join(repo, 'package.json'),
      JSON.stringify({ name: 'fake', private: true, scripts: { 'mock-llm': 'node mock.mjs' } }),
    );

    const env: NodeJS.ProcessEnv = { ...process.env, MOCK_LLM_PORT: String(busy) };
    delete env['LLM_BASE_URL'];
    const handle = await startMockLlm(repo, env);
    try {
      expect(handle.notes[0]).toContain(`默认端口 ${busy} 被占用`);
      expect(handle.env['LLM_BASE_URL']).not.toContain(`:${busy}/`);
      // 换了端口也明确告诉示例：这是课程命令启动的模拟模型
      expect(handle.env['LESSON_MOCK_LLM']).toBe('1');
      const response = await fetch(`${handle.env['LLM_BASE_URL']!.replace(/\/v1$/, '')}/healthz`);
      expect(response.ok).toBe(true);
    } finally {
      await handle.stop();
    }
  }, 30_000);

  it('MOCK_LLM_PORT 不是端口号时抛出说明', async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, MOCK_LLM_PORT: '0x' };
    delete env['LLM_BASE_URL'];
    const repo = tempDir();
    mkdirSync(join(repo, 'packages/mock-llm'), { recursive: true });
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { 'mock-llm': 'x' } }));
    await expect(startMockLlm(repo, env)).rejects.toBeInstanceOf(CliError);
  });
});
