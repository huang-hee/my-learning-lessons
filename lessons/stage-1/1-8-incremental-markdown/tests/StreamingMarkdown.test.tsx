import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { afterEach, test } from 'vitest';
import type * as ComponentModule from '../solution/src/StreamingMarkdown.tsx';
import { SAMPLE_DOCUMENT } from './sample-document.ts';

// 判题时由 pnpm lesson test 传入被测代码目录；直接运行 vitest 时测参考答案
const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
// 用文件路径而不是 file:// 地址导入：测试运行器对地址里编码过的中文、空格处理不一致
const { StreamingMarkdown } = (await import(
  join(target, 'src', 'StreamingMarkdown.tsx')
)) as typeof ComponentModule;

afterEach(() => {
  cleanup();
});

/** 失败说明分三段：发生了什么、期望什么、实际是什么。期望和实际里的换行写成 ⏎，保持一行 */
function fail(what: string, expected: string, actual: string): never {
  const line = (text: string) => text.replaceAll('\n', '⏎');
  throw new Error(`${what}\n期望：${line(expected)}\n实际：${line(actual)}`);
}

/** 失败说明里只显示收到的文字的最后一段，换行写成 ⏎ */
function lastPart(text: string): string {
  const shown = text.length > 24 ? `…${text.slice(-24)}` : text;
  return `「${shown.replaceAll('\n', '⏎')}」`;
}

function mount(components?: Components) {
  const view = render(<div />);
  const root = view.container.firstElementChild as HTMLElement;
  const show = (text: string, streaming = true) =>
    view.rerender(
      <div>
        <StreamingMarkdown text={text} streaming={streaming} components={components} />
      </div>,
    );
  return { root, show };
}

/** 把文字逐字交给组件，每到一个字调用一次 check；最后标记生成结束 */
function streamByChar(
  document: string,
  check: (root: HTMLElement, received: string) => void,
  components?: Components,
) {
  const { root, show } = mount(components);
  const chars = Array.from(document);
  for (let index = 1; index <= chars.length; index += 1) {
    const received = chars.slice(0, index).join('');
    show(received);
    check(root, received);
  }
  show(document, false);
  return root;
}

/** 页面上看得到的文字，不含代码块 */
function textOutsideCode(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('pre').forEach((pre) => pre.remove());
  return copy.textContent ?? '';
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return '';
}

test('已完成的块在后续文字到达时不再重新渲染', () => {
  const renders = new Map<string, number>();
  // 数每个段落被渲染了几次：components 的引用保持不变，变的只有文字
  const components: Components = {
    p({ children }) {
      const key = textOf(children);
      renders.set(key, (renders.get(key) ?? 0) + 1);
      return <p>{children}</p>;
    },
  };
  const first = '第一段已经写完了。';
  const { show } = mount(components);
  let received = `${first}\n\n第二段`;
  show(received);
  const before = renders.get(first) ?? 0;
  if (before === 0)
    fail(`收到${lastPart(received)}后，第一段应该显示出来`, '渲染过 1 次以上', '没有渲染');

  const rest = '正在一个字一个字地生成，后面还有第三段。\n\n第三段也在生成';
  for (const char of rest) {
    received += char;
    show(received);
  }
  const after = renders.get(first) ?? 0;
  if (after !== before) {
    fail(
      `第一段在收到空行和第二段的开头后就已经写完，之后又到了 ${rest.length} 个字，它被跟着重新渲染了。已完成的块要用 memo 包起来，传给它的 props（插件列表、components）引用也要保持不变；也可能是切得太晚：空行后面那一行一出现第一个字（不是缩进或列表标记）就该把前面的块切出去，不要等它写完`,
      `后面的 ${rest.length} 个字到达期间，第一段渲染 0 次`,
      `渲染了 ${after - before} 次`,
    );
  }
});

test('代码块没写完时就按代码块显示，看不到围栏的反引号', () => {
  const code = 'squares = [x ** 2 for x in range(5)]\nprint(squares)\n';
  const document = `计算平方：\n\n\`\`\`python\n${code}\`\`\`\n\n算完了。`;
  let sawCodeEarly = false;
  streamByChar(document, (root, received) => {
    const outside = textOutsideCode(root);
    if (outside.includes('`')) {
      fail(
        `收到${lastPart(received)}时，代码块外面出现了反引号`,
        '围栏的反引号不显示',
        `页面文字：「${outside}」`,
      );
    }
    const pre = root.querySelectorAll('pre');
    if (pre.length > 1)
      fail(`收到${lastPart(received)}时出现了多个代码块`, '1 个代码块', `${pre.length} 个`);
    // 代码块的内容总以换行结尾，比较时去掉它
    const shown = (pre[0]?.textContent ?? '').replace(/\n$/, '');
    if (!code.startsWith(shown)) {
      fail(
        `收到${lastPart(received)}时，代码块里的内容被改了：代码里的 **、[、反引号都是普通字符，既不能补全也不能去掉`,
        '已收到的那部分代码',
        `「${shown.replaceAll('\n', '⏎')}」`,
      );
    }
    if (received.endsWith('squares =') && shown === '') {
      fail(
        `收到${lastPart(received)}时，代码还没写完，但应该已经按代码块显示`,
        '在 <pre> 里看到 squares =',
        `页面文字：「${outside}」`,
      );
    }
    if (shown.startsWith('squares =')) sawCodeEarly = true;
  });
  if (!sawCodeEarly) fail('整个过程中都没有看到代码块', '代码开始写时就出现 <pre>', '没有出现');
});

test('代码块里的空行不会把代码块切开', () => {
  const code = 'const total = items.length;\n\nconsole.log(total);\n\nexport { total };\n';
  const document = `示例：\n\n\`\`\`ts\n${code}\`\`\`\n\n说明结束。`;
  const root = streamByChar(document, (root, received) => {
    const pre = root.querySelectorAll('pre');
    const outside = textOutsideCode(root);
    if (pre.length > 1 || /console|export/.test(outside)) {
      fail(
        `收到${lastPart(received)}时，代码块在空行处被切开了：围栏里的空行不是块的边界`,
        '只有 1 个代码块，代码都在里面',
        `${pre.length} 个代码块，代码块外的文字：「${outside}」`,
      );
    }
  });
  const shown = root.querySelector('pre')?.textContent ?? '';
  if (shown !== code) fail('生成结束后代码块的内容不完整', `「${code}」`, `「${shown}」`);
});

test('列表和表格流到一半时不闪：不会冒出标题、竖线或错位的列表项', () => {
  const document = [
    '步骤如下：',
    '1. 安装依赖',
    '2. 启动服务',
    '',
    '注意事项：',
    '- 端口别冲突',
    '- 先装依赖',
    '',
    '| 命令 | 作用 |',
    '| --- | --- |',
    '| pnpm dev | 启动开发服务 |',
    '| pnpm test | 判题 |',
    '',
    '完成。',
  ].join('\n');
  const final = render(<Markdown remarkPlugins={[remarkGfm]}>{document}</Markdown>).container;
  const finalItems = [...final.querySelectorAll('li')].map((li) => li.textContent ?? '');
  cleanup();

  streamByChar(document, (root, received) => {
    const heading = root.querySelector('h1, h2, h3, h4, h5, h6, hr');
    if (heading !== null) {
      fail(
        `收到${lastPart(received)}时出现了 <${heading.tagName.toLowerCase()}>：「文字⏎-」会被当成标题，「---」是分隔线`,
        '文档里没有标题和分隔线，过程中也不出现',
        `<${heading.tagName.toLowerCase()}>${heading.textContent ?? ''}`,
      );
    }
    [...root.querySelectorAll('li')].forEach((li, index) => {
      const shown = li.textContent ?? '';
      if (!(finalItems[index] ?? '').startsWith(shown)) {
        fail(
          `收到${lastPart(received)}时，第 ${index + 1} 个列表项的文字不对：下一项的编号还没写完，被并进了上一项`,
          `「${finalItems[index] ?? '（没有这一项）'}」的开头`,
          `「${shown.replaceAll('\n', '⏎')}」`,
        );
      }
    });
    const copy = root.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('table').forEach((table) => table.remove());
    if ((copy.textContent ?? '').includes('|')) {
      fail(
        `收到${lastPart(received)}时，表格外面出现了竖线：表头写完、分隔行还没到时，它只是一行普通文字`,
        '竖线只出现在表格里',
        `表格外的文字：「${copy.textContent ?? ''}」`,
      );
    }
  });
});

test('链接没写完时不显示半截语法，也不会指向半截地址', () => {
  const document = '详见[官方文档](https://react.dev/reference/react)，或者看[示例](./demo)。';
  const hrefs = ['https://react.dev/reference/react', './demo'];
  streamByChar(document, (root, received) => {
    const text = root.textContent ?? '';
    if (/[[\]()]/.test(text)) {
      fail(
        `收到${lastPart(received)}时，页面上出现了链接的半截语法`,
        '只显示链接文字，不显示 [ ] ( )',
        `「${text}」`,
      );
    }
    root.querySelectorAll('a').forEach((a) => {
      const href = a.getAttribute('href') ?? '';
      if (!hrefs.includes(href)) {
        fail(
          `收到${lastPart(received)}时，页面上有一个指向半截地址的链接，用户点了会去错的地方`,
          `地址写完之前不出现链接，写完后指向 ${hrefs.join(' 或 ')}`,
          `<a href="${href}">${a.textContent ?? ''}</a>`,
        );
      }
    });
  });
});

test('行内代码和加粗没写完时已按格式显示，看不到反引号和星号', () => {
  const document = '运行 `pnpm lesson test 1.8` 之前，先读**判题说明**和**常见错误**。';
  let sawCode = false;
  let sawBold = false;
  streamByChar(document, (root, received) => {
    const text = root.textContent ?? '';
    if (/[`*]/.test(text)) {
      fail(
        `收到${lastPart(received)}时，页面上出现了反引号或星号`,
        '行内代码和加粗的标记不显示',
        `「${text}」`,
      );
    }
    if (received.endsWith('`pnpm')) {
      sawCode = root.querySelector('code')?.textContent === 'pnpm';
      if (!sawCode)
        fail(
          `收到${lastPart(received)}时，行内代码还没闭合，但应该已经按代码显示`,
          '<code>pnpm</code>',
          root.innerHTML,
        );
    }
    if (received.endsWith('**判题')) {
      sawBold = root.querySelector('strong')?.textContent === '判题';
      if (!sawBold)
        fail(
          `收到${lastPart(received)}时，加粗还没闭合，但应该已经加粗显示`,
          '<strong>判题</strong>',
          root.innerHTML,
        );
    }
  });
  if (!sawCode || !sawBold)
    fail('过程中没有检查到行内代码和加粗', '两者都出现过', `行内代码 ${sawCode}，加粗 ${sawBold}`);
});

test('原始 HTML 和 javascript: 链接不会生效', () => {
  const document = [
    '<img src="x" onerror="alert(1)">',
    '',
    '[点我](javascript:alert(1))',
    '',
    '<a href="javascript:alert(2)">也点我</a>',
    '',
    '<script>alert(3)</script>',
  ].join('\n');
  const check = (root: HTMLElement, when: string) => {
    const element = root.querySelector('img, script, iframe, object, embed');
    if (element !== null) {
      fail(
        `${when}，模型输出里的 HTML 变成了真的元素，可以执行脚本`,
        '原始 HTML 按文字显示或者不显示',
        element.outerHTML,
      );
    }
    for (const node of root.querySelectorAll('*')) {
      for (const { name, value } of node.attributes) {
        if (name.startsWith('on') || value.includes('alert(')) {
          fail(
            `${when}，模型给的脚本进了元素的属性，点一下或者加载时就会执行`,
            '链接地址里没有模型给的 javascript: 代码，也没有 on 开头的事件属性',
            node.outerHTML,
          );
        }
      }
    }
  };
  const root = streamByChar(document, (root, received) =>
    check(root, `收到${lastPart(received)}时`),
  );
  check(root, '生成结束后');
});

/** 去掉块之间的空白文字节点（代码块里的空白保留）和外层容器，返回各个块级元素的 HTML */
function normalized(root: HTMLElement): string[] {
  const copy = root.cloneNode(true) as HTMLElement;
  const walker = copy.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  const blank: Text[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.trim() === '' && node.parentElement?.closest('pre') === null) {
      blank.push(node as Text);
    }
  }
  blank.forEach((node) => node.remove());
  // react-markdown 不会输出 div 这类容器；被测代码给整段或每一块套了外层元素时，剥掉外壳再比较
  const blocks: Element[] = [];
  const collect = (element: Element) => {
    if (['DIV', 'SECTION', 'ARTICLE'].includes(element.tagName)) {
      [...element.children].forEach(collect);
    } else {
      blocks.push(element);
    }
  };
  [...copy.children].forEach(collect);
  return blocks.map((block) => block.outerHTML);
}

/** 找出第一处不同的块，失败说明里只显示它 */
function expectSameBlocks(what: string, expected: string[], actual: string[]) {
  const short = (html: string | undefined) =>
    html === undefined ? '（没有）' : html.length > 160 ? `${html.slice(0, 160)}…` : html;
  const length = Math.max(expected.length, actual.length);
  for (let index = 0; index < length; index += 1) {
    if (expected[index] !== actual[index]) {
      fail(`${what}。从第 ${index + 1} 个块开始不同`, short(expected[index]), short(actual[index]));
    }
  }
}

/** 可重复的伪随机数，每次判题切出的片都一样 */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

test('逐字到达和一次性给全文，最终显示的内容相同', () => {
  const whole = render(
    <div>
      <Markdown remarkPlugins={[remarkGfm]}>{SAMPLE_DOCUMENT}</Markdown>
    </div>,
  ).container.firstElementChild as HTMLElement;
  const expected = normalized(whole);
  cleanup();

  const byChar = streamByChar(SAMPLE_DOCUMENT, () => {});
  expectSameBlocks(
    '样例文档逐字到达、生成结束后，显示结果和整篇一次性解析的不一样。常见原因：在空行处切开了列表（列表项之间有空行）或缩进的续行，或者生成结束后尾部还在补全',
    expected,
    normalized(byChar),
  );
  cleanup();

  // 网络分片大小不固定：再按 1～7 个字随机切一遍
  const random = seeded(7);
  const { root, show } = mount();
  const chars = Array.from(SAMPLE_DOCUMENT);
  for (let end = 0; end < chars.length;) {
    end = Math.min(chars.length, end + 1 + Math.floor(random() * 7));
    show(chars.slice(0, end).join(''));
  }
  show(SAMPLE_DOCUMENT, false);
  expectSameBlocks(
    '样例文档按随机大小的片到达后，显示结果和整篇一次性解析的不一样',
    expected,
    normalized(root),
  );
});
