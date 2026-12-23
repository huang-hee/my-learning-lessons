import type { Code, Root } from 'mdast';
import { describe, expect, it } from 'vitest';
import remarkLessonCode, {
  decodeLineNumbers,
  encodeLineNumbers,
  getMetaValue,
  sliceSource,
  sliceSourceWithLines,
  sliceSourceWithStart,
} from '../plugins/remark-lesson-code.ts';

const TS_SOURCE = [
  "import { stream } from './stream.ts';",
  '',
  'export function main() {',
  '  // #region setup',
  '  const client = createClient();',
  '  // region inner',
  '  client.connect();',
  '  // endregion inner',
  '',
  '  // #endregion setup',
  '  return client;',
  '}',
  '',
].join('\n');

const PY_SOURCE = [
  'import asyncio',
  '',
  'async def main():',
  '    # region gather',
  '    results = await asyncio.gather(',
  '        fetch(1),',
  '        fetch(2),',
  '    )',
  '    # endregion gather',
  '    return results',
  '',
].join('\n');

const REPO_ROOT = '/repo';
const MARKDOWN_PATH = '/repo/site/docs/stage-1/1-7-minimal-chat/index.mdx';

function codeNode(meta: string | null, value = TS_SOURCE): Code {
  return { type: 'code', lang: 'ts', meta, value };
}

function run(nodes: Code[], filePath: string | null = MARKDOWN_PATH): Root {
  const tree: Root = { type: 'root', children: nodes };
  remarkLessonCode({ repoRoot: REPO_ROOT })(tree, { path: filePath ?? undefined });
  return tree;
}

describe('sliceSource 区域', () => {
  it('截取 ts 区域，过滤嵌套的标记行并去掉公共缩进和末尾空行', () => {
    expect(sliceSource(TS_SOURCE, { region: 'setup' })).toBe(
      ['const client = createClient();', 'client.connect();'].join('\n'),
    );
  });

  it('截取嵌套在内部的区域', () => {
    expect(sliceSource(TS_SOURCE, { region: 'inner' })).toBe('client.connect();');
  });

  it('截取 py 区域并保留相对缩进', () => {
    expect(sliceSource(PY_SOURCE, { region: 'gather' })).toBe(
      ['results = await asyncio.gather(', '    fetch(1),', '    fetch(2),', ')'].join('\n'),
    );
  });

  it('接受紧贴的 #region 写法；endregion 必须带同名名字', () => {
    const source = [
      '#region a',
      'x = 1',
      '#region b',
      'y = 2',
      '#endregion b',
      '#endregion a',
    ].join('\n');
    expect(sliceSource(source, { region: 'a' })).toBe('x = 1\ny = 2');
  });

  it('区域名可以是中文、可以含空格', () => {
    const source = ['// region SSE 格式', 'send();', '// endregion SSE 格式'].join('\n');
    expect(sliceSource(source, { region: 'SSE 格式' })).toBe('send();');
  });

  it('SQL 用 -- 写区域标记', () => {
    const source = ['-- region 表', 'create table t ();', '-- endregion 表', '-- 普通注释'].join(
      '\n',
    );
    expect(sliceSource(source, { region: '表' })).toBe('create table t ();');
    expect(sliceSource(source)).toBe('create table t ();\n-- 普通注释');
  });

  it('XML、HTML 用 <!-- --> 写区域标记，紧贴注释符号也认', () => {
    const source = [
      '<project>',
      '  <!-- #region 依赖 管理 -->',
      '  <dependencies>',
      '    <!-- 普通注释 -->',
      '    <!--region 内层-->',
      '    <dependency />',
      '    <!--endregion 内层-->',
      '  </dependencies>',
      '  <!-- #endregion 依赖 管理 -->',
      '</project>',
    ].join('\n');
    expect(sliceSourceWithLines(source, { region: '依赖 管理' })).toEqual({
      code: '<dependencies>\n  <!-- 普通注释 -->\n  <dependency />\n</dependencies>',
      lineNumbers: [3, 4, 6, 8],
      startLine: 3,
    });
    expect(sliceSource(source, { region: '内层' })).toBe('<dependency />');
  });

  it('没有写完的 XML 注释、同一行后面还有内容的注释不是标记', () => {
    const source = [
      '<!-- region a',
      '-->',
      '<!-- region b --><b />',
      'x',
      '<!-- endregion b -->',
    ].join('\n');
    expect(sliceSource(source)).toBe(source);
  });

  it.each([
    ['YAML', '# region 服务', 'services:', '# endregion 服务'],
    ['TOML', '# region 依赖', '[dependencies]', '# endregion 依赖'],
    ['Dockerfile', '# region 构建', 'RUN npm ci', '# endregion 构建'],
    ['properties', '#region 端口', 'server.port=8080', '#endregion 端口'],
    ['Shell、nginx', '# #region 转发', 'proxy_pass http://app;', '# #endregion 转发'],
    ['SQL', '-- #region 表', 'create table t ();', '-- #endregion 表'],
  ])('%s 的区域标记', (_, start, code, end) => {
    const name = start.split(' ').at(-1)!;
    expect(sliceSource(['x', start, code, end, 'y'].join('\n'), { region: name })).toBe(code);
  });

  it('落单的 region 注释是普通注释，保留在代码里', () => {
    const source = ['def f():', '    # region 选择要看部署文档', '    return 1'].join('\n');
    expect(sliceSource(source)).toBe(source);
  });

  it('交叉的区域不算配对，引用时报错', () => {
    const source = [
      '// region o',
      '// region r',
      'x',
      '// endregion o',
      'y',
      '// endregion r',
    ].join('\n');
    expect(() => sliceSource(source, { region: 'r' })).toThrow(/区域「r」.*交叉/);
  });

  it('区域里只有空行时报错', () => {
    expect(() => sliceSource('// region r\n\n// endregion r', { region: 'r' })).toThrow(
      /区域「r」里没有代码/,
    );
  });

  it('去掉首尾空行', () => {
    expect(
      sliceSource(['// region r', '', '  x', '', '// endregion r'].join('\n'), { region: 'r' }),
    ).toBe('x');
  });

  it('不传区域和行号时返回整个文件，同样过滤标记行', () => {
    expect(sliceSource(PY_SOURCE)).toBe(
      [
        'import asyncio',
        '',
        'async def main():',
        '    results = await asyncio.gather(',
        '        fetch(1),',
        '        fetch(2),',
        '    )',
        '    return results',
      ].join('\n'),
    );
  });

  it('处理 CRLF 换行', () => {
    const source = '// region a\r\n  one\r\n  two\r\n// endregion a\r\n';
    expect(sliceSource(source, { region: 'a' })).toBe('one\ntwo');
  });
});

describe('sliceSource 行号', () => {
  const source = ['a', '  b', '  c', '  d', ''].join('\n');

  it('3-4 取闭区间并去缩进', () => {
    expect(sliceSource(source, { lines: '3-4' })).toBe('c\nd');
  });

  it('单行 3', () => {
    expect(sliceSource(source, { lines: '3' })).toBe('c');
  });

  it('3- 取到文件末尾，末尾换行不算一行', () => {
    expect(sliceSource(source, { lines: '2-' })).toBe('b\nc\nd');
  });

  it('行号范围里的区域标记行也会被过滤', () => {
    expect(sliceSource(TS_SOURCE, { lines: '4-8' })).toBe(
      'const client = createClient();\nclient.connect();',
    );
  });
});

describe('sliceSource 报错', () => {
  const file = './src/main.ts';

  it('区域不存在', () => {
    expect(() => sliceSource(TS_SOURCE, { file, region: 'missing' })).toThrow(
      /\.\/src\/main\.ts：区域「missing」不存在（文件共 12 行）/,
    );
  });

  it('区域没有闭合', () => {
    const source = '// region open\nconst a = 1;\n';
    expect(() => sliceSource(source, { file, region: 'open' })).toThrow(
      /src\/main\.ts.*区域「open」.*没有对应的「endregion open」.*文件共 2 行/,
    );
  });

  it('区域名重复', () => {
    const source = '// region a\n// endregion a\n// region a\n// endregion a';
    expect(() => sliceSource(source, { file, region: 'a' })).toThrow(/出现了 2 次/);
  });

  it.each([
    ['13', /行号范围「13」超出文件行数（文件共 12 行）/],
    ['10-20', /行号范围「10-20」超出文件行数/],
    ['0-3', /行号范围「0-3」不合法/],
    ['8-3', /行号范围「8-3」不合法/],
    ['abc', /行号范围「abc」格式不对/],
    ['3-x', /行号范围「3-x」格式不对/],
  ])('行号 %s 非法或越界', (lines, message) => {
    expect(() => sliceSource(TS_SOURCE, { file, lines })).toThrow(message);
    expect(() => sliceSource(TS_SOURCE, { file, lines })).toThrow(file);
  });

  it('region 与 lines 同时出现', () => {
    expect(() => sliceSource(TS_SOURCE, { file, region: 'setup', lines: '1-2' })).toThrow(
      /不能同时使用/,
    );
  });
});

describe('getMetaValue', () => {
  it('支持双引号、单引号和不带引号', () => {
    const meta = `file="./a.ts" region='setup' lines=3-8`;
    expect(getMetaValue(meta, 'file')).toBe('./a.ts');
    expect(getMetaValue(meta, 'region')).toBe('setup');
    expect(getMetaValue(meta, 'lines')).toBe('3-8');
    expect(getMetaValue(meta, 'title')).toBeUndefined();
    expect(getMetaValue(null, 'file')).toBeUndefined();
  });
});

describe('remarkLessonCode', () => {
  it('截取内容并自动补相对仓库根的标题', () => {
    const node = codeNode(
      'file="../../../../lessons/stage-1/1-7-minimal-chat/src/main.ts" region="inner"',
    );
    run([node]);
    expect(node.value).toBe('client.connect();');
    expect(getMetaValue(node.meta, 'title')).toBe('lessons/stage-1/1-7-minimal-chat/src/main.ts');
    expect(getMetaValue(node.meta, 'region')).toBe('inner');
  });

  it('已有 title 时不覆盖', () => {
    const node = codeNode('file="./main.ts" title="入口" lines="1"');
    run([node]);
    expect(node.value).toBe("import { stream } from './stream.ts';");
    expect(node.meta).toBe('file="./main.ts" title="入口" lines="1" sourceLines="1"');
  });

  it('解析 <root>/ 与 / 开头的路径', () => {
    const rootNode = codeNode('file="<root>/../lessons/a.ts" lines="1"');
    const docNode = codeNode('file="/stage-1/a.ts" lines="1"');
    const tree: Root = { type: 'root', children: [rootNode, docNode] };
    remarkLessonCode({ repoRoot: REPO_ROOT, root: '/repo/site', docDirectory: '/repo/site/docs' })(
      tree,
      { path: MARKDOWN_PATH },
    );
    expect(getMetaValue(rootNode.meta, 'title')).toBe('lessons/a.ts');
    expect(getMetaValue(docNode.meta, 'title')).toBe('site/docs/stage-1/a.ts');
  });

  it('没有 file 的代码块原样保留', () => {
    const plain = codeNode('title="x"', '  // region a\n  keep\n');
    const noMeta = codeNode(null, 'echo hi');
    run([plain, noMeta]);
    expect(plain.value).toBe('  // region a\n  keep\n');
    expect(plain.meta).toBe('title="x"');
    expect(noMeta.value).toBe('echo hi');
    expect(noMeta.meta).toBeNull();
  });

  it('截取失败时抛错，信息带 file 原值', () => {
    expect(() => run([codeNode('file="./main.ts" region="nope"')])).toThrow(
      /\.\/main\.ts：区域「nope」不存在/,
    );
  });

  it('缺少 repoRoot 时立即报错', () => {
    expect(() => remarkLessonCode({ repoRoot: '' })).toThrow(/repoRoot/);
  });

  it('拿不到课文路径时报错', () => {
    expect(() => run([codeNode('file="./main.ts"')], null)).toThrow(/课文文件路径/);
  });
});

describe('源文件真实行号', () => {
  const source = ['a', '// region x', 'b', 'c', '// endregion x', 'd'].join('\n');
  it('区域从标记的下一行开始计', () => {
    expect(sliceSourceWithStart(source, { region: 'x' })).toEqual({ code: 'b\nc', startLine: 3 });
  });
  it('按行号截取从起始行开始计，开头的标记行跳过', () => {
    expect(sliceSourceWithStart(source, { lines: '2-4' })).toEqual({ code: 'b\nc', startLine: 3 });
    expect(sliceSourceWithStart(source, { lines: '1-1' }).startLine).toBe(1);
  });
  it('整文件引用从 1 开始', () => {
    expect(sliceSourceWithStart('x\ny').startLine).toBe(1);
  });
});

describe('逐行真实行号', () => {
  it('区域里夹着内层标记时，后面的行号不错位', () => {
    const nested = [
      'a',
      '// region outer',
      'line3',
      '// region inner',
      'line5',
      '// endregion inner',
      'line7',
      '// endregion outer',
    ].join('\n');
    expect(sliceSourceWithLines(nested, { region: 'outer' })).toEqual({
      code: 'line3\nline5\nline7',
      lineNumbers: [3, 5, 7],
      startLine: 3,
    });
    expect(sliceSourceWithLines(nested, { lines: '3-7' }).lineNumbers).toEqual([3, 5, 7]);
  });

  it('行号压缩与展开互逆', () => {
    expect(encodeLineNumbers([18, 19, 20, 22, 25, 26])).toBe('18-20,22,25-26');
    expect(decodeLineNumbers('18-20,22,25-26')).toEqual([18, 19, 20, 22, 25, 26]);
  });
});

describe('引用路径必须在仓库内', () => {
  it('越出仓库时报错，写了 title 也一样', () => {
    for (const meta of [
      'file="../../../../../../../etc/hosts"',
      'file="../../../../../../../etc/hosts" title="x"',
    ]) {
      const node = codeNode(meta);
      expect(() => run([node])).toThrow(/仓库之外/);
    }
  });
});
