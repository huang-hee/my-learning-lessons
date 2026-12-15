import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/**
 * 对仓库里每个带 pyproject.toml 的 Python 项目（课程、Agent 服务的 Python 版等）运行 ruff。
 * ruff 是各项目的开发依赖，版本由项目的 uv.lock 锁定（--locked），不另装一份全局的。
 * 加 --fix 时自动修复并格式化。
 */
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const { values } = parseArgs({ options: { fix: { type: 'boolean' } } });
const fix = values.fix === true;

/**
 * 用 git 列出会被提交的 pyproject.toml，任意深度都能找到；
 * 被 .gitignore 忽略的（workspace/、虚拟环境、依赖目录）不算。
 */
function pythonProjects(): string[] {
  const result = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*pyproject.toml'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  if (result.error !== undefined || result.status !== 0) {
    console.error(`无法用 git 列出 Python 项目：${result.error?.message ?? result.stderr.trim()}`);
    process.exit(3);
  }
  const files = result.stdout.split('\0').filter((file) => file.endsWith('pyproject.toml'));
  return [...new Set(files.map((file) => join(repoRoot, dirname(file))))].sort();
}

/** ruff 的退出码：0 没问题，1 有规范问题；其他是 uv 或 ruff 本身出错（锁文件不一致、没装 ruff 等）。 */
type RuffResult = 'ok' | 'issues' | 'error';

function ruff(dir: string, args: string[]): RuffResult {
  const result = spawnSync('uv', ['run', '--locked', '--project', dir, 'ruff', ...args, dir], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  if (result.error !== undefined) {
    console.error(
      `无法运行 uv：${result.error.message}。安装方法：https://docs.astral.sh/uv/getting-started/installation/`,
    );
    process.exit(3);
  }
  if (result.status === 0) return 'ok';
  return result.status === 1 ? 'issues' : 'error';
}

const projects = pythonProjects();
if (projects.length === 0) {
  console.log('没有 Python 项目，没有可检查的内容');
  process.exit(0);
}

let withIssues = 0;
let withErrors = 0;
for (const dir of projects) {
  console.log(`\n${relative(repoRoot, dir)}`);
  // 两项都跑完再汇总，一次看到全部问题；--fix 时检查没修完也照样格式化
  const results = fix
    ? [ruff(dir, ['check', '--fix']), ruff(dir, ['format'])]
    : [ruff(dir, ['check']), ruff(dir, ['format', '--check'])];
  if (results.includes('error')) withErrors += 1;
  else if (results.includes('issues')) withIssues += 1;
}

if (withIssues === 0 && withErrors === 0) {
  console.log(`\n${projects.length} 个 Python 项目的规范检查全部通过`);
} else {
  if (withIssues > 0) {
    console.log(
      fix
        ? `\n${withIssues} 个 Python 项目还有不能自动修复的问题，按上面的提示手动修改`
        : `\n${withIssues} 个 Python 项目没通过规范检查；运行 pnpm lint:py --fix 自动修复格式和部分问题`,
    );
  }
  if (withErrors > 0) {
    console.log(
      `\n${withErrors} 个 Python 项目没能运行 ruff（原因见上面 uv 或 ruff 的输出）：` +
        '锁文件和 pyproject.toml 不一致时在项目目录运行 uv lock；没把 ruff 加进开发依赖时运行 uv add --dev ruff',
    );
  }
}
process.exitCode = withErrors > 0 ? 3 : withIssues > 0 ? 1 : 0;
