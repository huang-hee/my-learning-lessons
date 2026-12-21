import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PageIndexInfo } from '@rspress/core';
import { expect, it } from 'vitest';
import { addLessonCodeToSearch } from '../plugins/lesson-search-content.ts';

it('把实际展示的区域和行号代码放入各自的小节，不索引未展示内容或重复片段', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mll-lesson-search-'));
  try {
    writeFileSync(
      path.join(directory, 'example.ts'),
      [
        'const outside = 1;',
        '// region 示例',
        'const inRegion = 2;',
        '// endregion 示例',
        'const selectedLine = 3;',
        'const outsideAgain = 4;',
      ].join('\n'),
    );
    const region = '```ts file="./example.ts" region="示例"\n```';
    const lines = '```ts file="./example.ts" lines="5-5"\n```';
    const source = [
      '开头',
      '## 第一节',
      '原文里的代码也要保留。',
      '```js\nconst inline = 0;\n```',
      region,
      region,
      '### 第二节',
      lines,
      '## 第三节',
      '结尾',
    ].join('\n\n');
    const original =
      '开头\n\n第一节\n\n原文里的代码也要保留。\n\nconst inline = 0;\n\n第二节\n\n第三节\n\n结尾';
    const page: PageIndexInfo = {
      content: original,
      toc: [
        { id: 'first', text: '第一节', depth: 2, charIndex: original.indexOf('第一节') },
        { id: 'second', text: '第二节', depth: 3, charIndex: original.indexOf('第二节') },
        { id: 'third', text: '第三节', depth: 2, charIndex: original.indexOf('第三节') },
      ],
      _flattenContent: source,
      _filepath: path.join(directory, 'index.mdx'),
      _relativePath: 'index.mdx',
      frontmatter: {},
      lang: 'zh',
      version: '',
      routePath: '/lesson/',
      title: '课程',
    };

    await addLessonCodeToSearch(page, { repoRoot: directory, docDirectory: directory });

    expect(page.content).toBe(
      '开头\n\n第一节\n\n原文里的代码也要保留。\n\nconst inline = 0;\n\nconst inRegion = 2;\n\n第二节\n\nconst selectedLine = 3;\n\n第三节\n\n结尾',
    );
    expect(
      page.toc.map(({ id, text, charIndex }) => [
        id,
        page.content.slice(charIndex, charIndex + text.length),
      ]),
    ).toEqual([
      ['first', '第一节'],
      ['second', '第二节'],
      ['third', '第三节'],
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
