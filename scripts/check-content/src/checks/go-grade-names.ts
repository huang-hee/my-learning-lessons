import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LESSONS_DIR, listCodeDirs } from '../lesson-files.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

const ALLOWED = /^(?:(?:Test|Benchmark|Fuzz|Example)(?![a-z])|TestMain$|grade|newGrade|_$)/;

/** 判题代码顶层的函数、类型、变量、常量里，没有以 grade 或 newGrade 开头的。方法不算，它不会重名。 */
export function findUnprefixedNames(source: string): { name: string; line: number }[] {
  // package x_test 是另一个包，和练习的名字互不影响
  if (/^package\s+\w+_test\b/m.test(source)) return [];
  const code = source.replace(/\/\*[\s\S]*?\*\/|`[^`]*`/g, (text) => text.replace(/[^\n]/g, ' '));
  const found: { name: string; line: number }[] = [];
  let group = false;
  code.split('\n').forEach((text, index) => {
    if (/^(?:var|const|type)\s*\(/.test(text)) group = true;
    else if (text.startsWith(')')) group = false;
    // gofmt 之后，分组里的声明正好缩进一层，更深的是值
    const names =
      /^func\s+(\w+)/.exec(text)?.[1] ??
      /^type\s+(\w+)/.exec(text)?.[1] ??
      /^(?:var|const)\s+(\w+(?:\s*,\s*\w+)*)/.exec(text)?.[1] ??
      (group ? /^\t(\w+(?:\s*,\s*\w+)*)/.exec(text)?.[1] : undefined);
    for (const name of names?.split(/\s*,\s*/) ?? []) {
      if (!ALLOWED.test(name)) found.push({ name, line: index + 1 });
    }
  });
  return found;
}

/** 判题目录里的 Go 测试文件，相对 tests/ */
function listGoTests(tests: string): string[] {
  if (!existsSync(tests)) return [];
  return readdirSync(tests, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('_test.go'))
    .map((file) => file.replaceAll('\\', '/'));
}

/**
 * Go 的判题代码和练习编译成同一个包，学习者自己加的函数和判题的辅助函数重名就编译不过。
 * 判题代码统一加前缀，学习者就不会碰上。
 */
export const goGradeNamesCheck: ContentCheck = {
  name: 'Go 判题代码的顶层名字以 grade 开头',
  run({ repoRoot }) {
    const lessons = listCodeDirs(repoRoot) ?? [];
    if (lessons.length === 0) return { nothingToCheck: `${LESSONS_DIR} 下还没有课程` };
    const issues: CheckIssue[] = [];
    for (const lesson of lessons) {
      const tests = join(lesson.absolute, 'tests');
      for (const file of listGoTests(tests)) {
        const names = findUnprefixedNames(readFileSync(join(tests, file), 'utf8'));
        if (names.length === 0) continue;
        issues.push({
          location: `${lesson.path}/tests/${file}:${names[0]!.line}`,
          message: `${names.map(({ name }) => name).join('、')} 可能和学习者起的名字重复，改成以 grade 或 newGrade 开头`,
        });
      }
    }
    return issues;
  },
};
