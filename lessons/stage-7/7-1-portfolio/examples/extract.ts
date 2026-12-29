// 用法：node examples/extract.ts <课程编号> <新目录> [--try]
// 把 workspace/<编号> 里的练习抽成仓库外的独立目录；--try 改用参考答案，先看看效果
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { lessonDirs, repoRoot, SKIPPED } from '../dev/portfolio/course-files.ts';

/** Windows 上两个目录不在同一个盘时，relative 返回绝对路径 */
function isOutside(dir: string, path: string): boolean {
  const way = relative(dir, path);
  return way.startsWith('..') || isAbsolute(way);
}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

const [lesson, to] = process.argv.slice(2).filter((arg) => arg !== '--try');
if (lesson === undefined || to === undefined) stop('用法：node examples/extract.ts 2.20 <新目录>');
const course = lessonDirs(lesson) ?? stop(`没有 ${lesson} 这节课`);
const from = process.argv.includes('--try') ? course.solution : join(repoRoot, 'workspace', lesson);
if (!existsSync(from)) stop(`没有 ${relative(repoRoot, from)}，先完成这节课的练习`);
const target = resolve(to);
if (!isOutside(repoRoot, target)) stop('新目录要在课程仓库外面');
if (existsSync(target) && readdirSync(target).length > 0) stop(`${target} 不是空的，换一个目录`);

// #region copy
cpSync(from, target, {
  recursive: true,
  // 依赖重新装，.env、.env.local 这类本地密钥留在原处；tsconfig 指向课程仓库，下面另写一份
  filter: (path) => {
    const name = basename(path);
    const isSecret = name.startsWith('.env') && name !== '.env.example';
    return !SKIPPED.has(name) && !isSecret && name !== 'tsconfig.json';
  },
});
// #endregion copy

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}
const files = walk(target).map((path) => relative(target, path));
const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

// #region origin
/** 每个文件是谁写的：README 的「哪些是我做的」照这张表写 */
function originOf(file: string): string {
  const text = read(join(target, file));
  const starter = read(join(course.starter, file));
  if (text === starter) return '课程给的，没改过';
  if (text === read(join(course.solution, file))) return '和参考答案一样';
  return starter === undefined ? '你新写的' : '在起始代码上改的';
}
// #endregion origin
console.log(`从 ${relative(repoRoot, from)} 复制了 ${files.length} 个文件：`);
for (const file of files) console.log(`  ${originOf(file)}：${file}`);

const todo: string[] = [];
const code = files.filter((file) => /\.(?:tsx?|m?js)$/.test(file));
if (code.length > 0) writeNodeProject(code);
const python = join(course.dir, 'pyproject.toml');
if (existsSync(python)) {
  copyFileSync(python, join(target, 'pyproject.toml'));
  todo.push('pyproject.toml：删掉 lesson-kit 和指向 ../../../ 的路径依赖，再运行 uv lock');
}

/** 课程的依赖统一写在外层，抽出来以后每个包要有自己的版本号 */
function writeNodeProject(code: string[]): void {
  const imports = new Set<string>();
  for (const file of code) {
    const text = read(join(target, file)) ?? '';
    for (const [, name = ''] of text.matchAll(/(?:from|import)\s*\(?['"]([^'"]+)['"]/g)) {
      if (name.startsWith('.')) {
        const path = resolve(dirname(join(target, file)), name);
        if (isOutside(target, path)) todo.push(`${file}：${name} 在新目录外面`);
      } else if (!name.startsWith('node:')) {
        imports.add(
          name
            .split('/')
            .slice(0, name.startsWith('@') ? 2 : 1)
            .join('/'),
        );
      }
    }
  }
  const catalog = new Map(
    [
      ...(read(join(repoRoot, 'pnpm-workspace.yaml')) ?? '').matchAll(
        /^ {2}'?([^\s':]+)'?: (\S+)$/gm,
      ),
    ].map(([, name = '', version = '']) => [name, version]),
  );
  const pick = (names: Iterable<string>) =>
    Object.fromEntries(
      [...names]
        .filter((name) => catalog.has(name))
        .sort()
        .map((name) => [name, catalog.get(name)]),
    );
  for (const name of imports) {
    if (!catalog.has(name)) todo.push(`${name} 是课程仓库里的包，要换成自己的代码`);
  }
  const types = [...imports].map((name) => `@types/${name}`);
  const own = JSON.parse(read(join(target, 'package.json')) ?? '{}') as { scripts?: object };
  const manifest = {
    name: basename(target),
    version: '0.1.0',
    private: true,
    type: 'module',
    engines: { node: '>=24' },
    scripts: own.scripts ?? {},
    dependencies: pick(imports),
    devDependencies: pick(['@types/node', 'typescript', ...types]),
  };
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync(
    join(import.meta.dirname, '../starter/tsconfig.json'),
    join(target, 'tsconfig.json'),
  );
  if (code.some((file) => file.endsWith('.tsx'))) {
    todo.push(
      '有 React 页面：把课程里的 vite.config.ts、index.html 和 tsconfig 的 jsx 设置一起带过来',
    );
  }
}

mkdirSync(join(target, 'docs/decisions'), { recursive: true });
copyFileSync(join(repoRoot, 'LICENSE'), join(target, 'LICENSE'));
copyFileSync(
  join(import.meta.dirname, '../starter/docs/decisions/0000-template.md'),
  join(target, 'docs/decisions/0000-template.md'),
);
const ignore = join(target, '.gitignore');
if (!existsSync(ignore) || statSync(ignore).size === 0) {
  appendFileSync(ignore, 'node_modules/\n.venv/\ndist/\n.env*\n!.env.example\n');
}

console.log(todo.length === 0 ? '\n没有指向课程仓库的引用' : '\n还要自己处理：');
for (const item of new Set(todo)) console.log(`  ${item}`);
