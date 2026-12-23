import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findFunctions, type CLikeLanguage, type FunctionBody } from './clike.ts';
import { findTypeScriptFunctions } from './typescript.ts';

/**
 * 空实现：起始代码里学习者要改的函数，全部改成一进来就返回空值，其余（类型、配置、数据）保持原样。
 * 它不需要每节课另写文件，用来发现「什么都没做也能满足」的判题要求。
 */

interface Edit {
  /** 在原文里的位置（字符下标） */
  from: number;
  to: number;
  text: string;
}

const C_LIKE: Record<string, CLikeLanguage> = { '.java': 'java', '.go': 'go', '.rs': 'rust' };
const TYPESCRIPT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);
const PYTHON_FINDER = fileURLToPath(new URL('find_functions.py', import.meta.url));

type FoundFunction = Pick<FunctionBody, 'name' | 'text'> & { edit: Edit };

/** 命令前缀，如 ['uv', 'run', '--project', '<课程目录>', 'python']：用课程自己的 Python，语法版本才对得上 */
export type PythonCommand = readonly string[];

function findPython(source: string, python: PythonCommand): FoundFunction[] {
  const [command = 'python3', ...args] = python;
  const result = spawnSync(command, [...args, '-I', PYTHON_FINDER], {
    input: source,
    encoding: 'utf8',
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(`读不出 Python 函数：${result.error?.message ?? result.stderr.trim()}`);
  }
  const items = JSON.parse(result.stdout) as {
    name: string;
    line: number;
    column: number;
    sameLine: boolean;
    start: number;
    end: number;
  }[];
  const lines = source.split('\n');
  const offsets: number[] = [];
  let total = 0;
  for (const line of lines) {
    offsets.push(total);
    total += line.length + 1;
  }
  return items.map((item) => {
    const line = lines[item.line - 1]!;
    // ast 的列号按 UTF-8 字节算
    const column = Buffer.from(line).subarray(0, item.column).toString().length;
    const at = offsets[item.line - 1]! + (item.sameLine ? column : 0);
    const text = item.sameLine ? 'return None; ' : `${line.slice(0, column)}return None\n`;
    return {
      name: item.name,
      text: lines.slice(item.start - 1, item.end).join('\n'),
      edit: { from: at, to: at, text },
    };
  });
}

function findIn(source: string, extension: string, python: PythonCommand): FoundFunction[] {
  const language = C_LIKE[extension];
  if (language !== undefined) {
    return findFunctions(source, language).map(({ name, text, insertAt, stub }) => ({
      name,
      text,
      edit: { from: insertAt, to: insertAt, text: stub },
    }));
  }
  if (TYPESCRIPT.has(extension)) {
    return findTypeScriptFunctions(source, extension).map(
      ({ name, text, insertAt, replaceUntil, stub }) => ({
        name,
        text,
        edit: { from: insertAt, to: replaceUntil ?? insertAt, text: stub },
      }),
    );
  }
  return extension === '.py' ? findPython(source, python) : [];
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * 把起始代码里学习者要改的函数改成空实现。和参考答案里一模一样的函数是现成给的，不动。
 * 返回改写后的源码和改了哪些函数；没有可改的返回 undefined。
 */
export function stubSource(
  starter: string,
  solution: string | undefined,
  extension: string,
  python: PythonCommand = ['python3'],
): { source: string; functions: string[] } | undefined {
  const given = new Set(
    solution === undefined
      ? []
      : findIn(solution, extension, python).map((item) => `${item.name} ${normalize(item.text)}`),
  );
  const targets = findIn(starter, extension, python).filter(
    (item) => !given.has(`${item.name} ${normalize(item.text)}`),
  );
  if (targets.length === 0) return undefined;
  let stubbed = starter;
  for (const { edit } of [...targets].sort((a, b) => b.edit.from - a.edit.from)) {
    stubbed = stubbed.slice(0, edit.from) + edit.text + stubbed.slice(edit.to);
  }
  return { source: stubbed, functions: targets.map((item) => item.name) };
}

const GENERATED = new Set(['node_modules', 'target', 'dist', '__pycache__', '.venv']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return GENERATED.has(entry.name) ? [] : sourceFiles(path);
    const extension = extname(entry.name);
    const known = extension === '.py' || extension in C_LIKE || TYPESCRIPT.has(extension);
    return entry.isFile() && known && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

/** 就地改写 dir（起始代码的副本）；返回改成空实现的函数，写成「文件 函数名」 */
export function stubDirectory(dir: string, solutionDir: string, python: PythonCommand): string[] {
  return sourceFiles(dir).flatMap((path) => {
    const rel = relative(dir, path).split(sep).join('/');
    const starter = readFileSync(path, 'utf8');
    const solutionPath = join(solutionDir, rel);
    const solution = existsSync(solutionPath) ? readFileSync(solutionPath, 'utf8') : undefined;
    if (solution === starter) return [];
    const stubbed = stubSource(starter, solution, extname(path), python);
    if (stubbed === undefined) return [];
    writeFileSync(path, stubbed.source);
    return stubbed.functions.map((name) => `${rel} ${name}`);
  });
}
