import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Curriculum } from '@mll/curriculum';
import { afterEach, describe, expect, it } from 'vitest';
import { mavenIdentitiesCheck } from '../src/checks/maven-identities.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** 断言里要写成字符串类型，不然是 any */
const containing = (text: string) => expect.stringContaining(text) as string;

const LESSON = 'lessons/stage-9/9-1-java';

function check(poms: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), '标识-'));
  roots.push(root);
  mkdirSync(join(root, 'lessons'));
  for (const [dir, content] of Object.entries(poms)) {
    const file = join(root, dir, 'pom.xml');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return mavenIdentitiesCheck.run({ repoRoot: root, curriculum: {} as Curriculum });
}

const pom = (artifactId: string, before = '<groupId>com.mll</groupId>') =>
  `<project>${before}<artifactId>${artifactId}</artifactId><dependencies><dependency><groupId>org.junit</groupId><artifactId>junit</artifactId></dependency></dependencies></project>`;

describe('pom.xml 的标识', () => {
  it('各不相同时通过，target 里生成的不算', () => {
    expect(
      check({
        [`${LESSON}/starter`]: pom('lesson-starter'),
        [`${LESSON}/solution`]: pom('lesson-solution'),
        [`${LESSON}/examples/steps/step1`]: pom('lesson-step1'),
        [`${LESSON}/solution/target/classes`]: pom('lesson-solution'),
        'projects/agent-core/java': pom('lesson-solution', '<groupId>com.mll.projects</groupId>'),
      }),
    ).toEqual([]);
  });

  it('重复时列出全部文件；没写 groupId 的沿用父工程', () => {
    expect(
      check({
        [`${LESSON}/examples/steps/step1`]: pom('same'),
        [`${LESSON}/examples/steps/step2`]: pom(
          'same',
          '<parent><groupId>com.mll</groupId><artifactId>parent</artifactId></parent>',
        ),
        'projects/agent-core/java': pom('same'),
      }),
    ).toEqual([
      {
        location: `${LESSON}/examples/steps/step1/pom.xml`,
        message: containing(
          `com.mll:same 和 ${LESSON}/examples/steps/step2/pom.xml、projects/agent-core/java/pom.xml 重复`,
        ),
      },
    ]);
  });

  it('起始代码没加 -starter，或去掉以后和别的重复，都报出来', () => {
    const starter = `${LESSON}/starter/pom.xml`;
    expect(check({ [`${LESSON}/starter`]: pom('lesson') })).toMatchObject([
      { location: starter, message: containing(`${starter} 复制到 workspace 之后`) },
    ]);
    expect(
      check({
        [`${LESSON}/starter`]: pom('lesson-starter'),
        [`${LESSON}/solution`]: pom('lesson'),
      }),
    ).toMatchObject([{ message: containing('com.mll:lesson 和 ') }]);
  });

  it('没写 artifactId 的报出来；没有 pom.xml 时没有可检查的', () => {
    expect(check({ [`${LESSON}/starter`]: '<project></project>' })).toEqual([
      { location: `${LESSON}/starter/pom.xml`, message: '没有写 <artifactId>' },
    ]);
    expect(check({})).toEqual({ nothingToCheck: '仓库里还没有 pom.xml' });
  });
});
