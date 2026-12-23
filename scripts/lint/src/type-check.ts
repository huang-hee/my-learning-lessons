import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOLUTION_DIR, type Overlay, type OverlayTree } from './overlays.ts';

/**
 * 叠加后的类型检查。其他正确写法不在各课 typecheck 的范围里，判题又是去掉类型直接运行，
 * 类型错误只能在这里查出来。
 */
export interface TypeProblem {
  /** 仓库里的路径 */
  file: string;
  line: number;
  column: number;
  /** 错误码，如 TS2345 */
  code: string;
  message: string;
}

/** 解析 tsc --pretty false 的输出；缩进的行是上一条错误的补充说明 */
export function parseTypeErrors(output: string): TypeProblem[] {
  const problems: TypeProblem[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(\S.*)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line);
    if (match !== null) {
      problems.push({
        file: match[1]!.replaceAll('\\', '/'),
        line: Number(match[2]),
        column: Number(match[3]),
        code: match[4]!,
        message: match[5]!,
      });
    } else if (/^\s+\S/.test(line) && problems.length > 0) {
      problems.at(-1)!.message += `\n    ${line}`;
    }
  }
  return problems;
}

/**
 * 只查参考答案目录：示例和测试用的是参考答案的接口，换一种写法后对不上是正常的。
 * 返回交给 tsc 的配置，相对临时目录的根。
 */
export function writeTypeCheckConfig(root: string, overlay: Overlay): string {
  const own = `${overlay.lesson}/${SOLUTION_DIR}/tsconfig.json`;
  if (existsSync(join(root, own))) return own;
  const path = `${overlay.lesson}/tsconfig.overlay.json`;
  writeFileSync(
    join(root, path),
    JSON.stringify({ extends: './tsconfig.json', include: [SOLUTION_DIR] }),
  );
  return path;
}

export interface CommandResult {
  /** 被信号终止时为 null */
  code: number | null;
  output: string;
}

/** 检查一份写法；run 在临时目录的根下运行 tsc。tsc 自己没能跑完时抛错 */
export async function checkOverlayTypes(
  tree: Pick<OverlayTree, 'root' | 'toSource'>,
  overlay: Overlay,
  run: (args: string[]) => Promise<CommandResult>,
): Promise<TypeProblem[]> {
  const config = writeTypeCheckConfig(tree.root, overlay);
  const { code, output } = await run(['-p', config, '--noEmit', '--pretty', 'false']);
  if (code === 0) return [];
  const problems = parseTypeErrors(output);
  const label = `correct/${overlay.variant}`;
  if (problems.length === 0) {
    throw new Error(`${overlay.lesson}/${label} 的类型检查没能完成：\n${output.trim()}`);
  }
  return problems.map((problem) => {
    const file = tree.toSource(problem.file);
    // 错误出在没被替换的文件里：换掉的文件和它对不上
    const message =
      file === problem.file ? `叠加 ${label} 后：${problem.message}` : problem.message;
    return { ...problem, file, message };
  });
}
