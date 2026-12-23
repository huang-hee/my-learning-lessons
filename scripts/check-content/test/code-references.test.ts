import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Curriculum } from '@mll/curriculum';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codeReferencesCheck } from '../src/checks/code-references.ts';
import type { CheckIssue } from '../src/types.ts';

const TEXT = 'site/docs/stage-9/9-6-maven/index.mdx';
const POM = '../../../../lessons/stage-9/9-6-maven/pom.xml';

let repoRoot: string;
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repoRoot, path)), { recursive: true });
  writeFileSync(join(repoRoot, path), text);
};
beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), 'check-content-'));
  write(
    'lessons/stage-9/9-6-maven/pom.xml',
    '<project>\n  <!-- #region 依赖 -->\n  <dependencies />\n  <!-- #endregion 依赖 -->\n</project>\n',
  );
});
afterEach(() => rmSync(repoRoot, { recursive: true, force: true }));

const check = (...metas: string[]) => {
  write(TEXT, metas.map((meta) => `\`\`\`xml ${meta}\n\`\`\`\n`).join('\n'));
  return codeReferencesCheck.run({
    repoRoot,
    curriculum: { lessons: [] } as unknown as Curriculum,
  });
};

it('引用的文件、区域、行号都在时没有问题', () => {
  expect(
    check(`file="${POM}"`, `file="${POM}" region="依赖"`, `file="${POM}" lines="1-5"`),
  ).toEqual([]);
});

it('行号越界、区域不存在、文件不存在都报出，带课文的行号', () => {
  const outcome = check(
    `file="${POM}" lines="4-9"`,
    `file="${POM}" region="插件"`,
    'file="./no.xml"',
    `file="${POM}" region="依赖" lines="1"`,
  ) as CheckIssue[];
  expect(outcome.map(({ location }) => location)).toEqual(
    [1, 4, 7, 10].map((line) => `${TEXT}:${line}`),
  );
  const messages = outcome.map(({ message }) => message);
  expect(messages[0]).toContain('pom.xml：行号范围「4-9」超出文件行数（文件共 5 行）');
  expect(messages[1]).toContain('区域「插件」不存在');
  expect(messages[2]).toContain('no.xml：文件不存在');
  expect(messages[3]).toContain('不能同时使用');
});

it('还没有课文时说明没有可检查的内容', () => {
  expect(
    codeReferencesCheck.run({ repoRoot, curriculum: { lessons: [] } as unknown as Curriculum }),
  ).toHaveProperty('nothingToCheck');
});
