import { join } from 'node:path';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { vi } from 'vitest';
import { fail, setupJudge, type JudgePage } from '../../5-12-monaco-editor/dev/judge.ts';
import { createCatalog, handleApi, type Catalog } from '../dev/api.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const command = process.platform === 'darwin' ? 'Meta' : 'Control';

/** 判题服务的目录，和收到的查询。hold 可以扣住某个城市查询，broken 让它失败 */
interface Service {
  catalog: Catalog;
  searches: string[];
  hold: (keyword: string) => Promise<void> | undefined;
  broken: boolean;
  /** 收到几次核对引用，和扣住核对的开关 */
  checks: number;
  holdCheck: Promise<void> | undefined;
}
const services = new WeakMap<JudgePage, Service>();

const requirement = setupJudge({
  target,
  size: { width: 1200, height: 1000 },
  prepare(judge) {
    const service: Service = {
      catalog: createCatalog(),
      searches: [],
      hold: () => undefined,
      broken: false,
      checks: 0,
      holdCheck: undefined,
    };
    services.set(judge, service);
    judge.server.api = (request, response) => {
      void (async () => {
        const { pathname, searchParams } = new URL(request.url!, 'http://page');
        if (pathname === '/api/city-limits') {
          const keyword = searchParams.get('q') ?? '';
          service.searches.push(keyword);
          await service.hold(keyword);
          if (service.broken) {
            response.writeHead(500).end();
            return;
          }
        }
        if (pathname === '/api/references') {
          service.checks++;
          await service.holdCheck;
        }
        handleApi(service.catalog, request, response);
      })();
    };
  },
});

const trigger = 'src/ui/composer/trigger.ts';
const keys = 'src/ui/composer/keys.ts';
const reference = 'src/ui/composer/reference.ts';
const states = 'src/ui/composer/reference-states.ts';
const paste = 'src/ui/composer/paste.ts';
const richText = 'src/ui/composer/rich-text.ts';
const markdown = 'src/ui/composer/markdown.ts';
const remote = 'src/ui/composer/remote.ts';
const caret = 'src/ui/composer/reference-caret.ts';
const composer = 'src/session/Composer.tsx';
const commands = 'src/session/commands.ts';
const drafts = 'src/session/draft-store.ts';
const draftKeys = 'src/platform/draft-key.ts';
const draftSlots = 'src/session/draft-slots.ts';

interface Snapshot {
  text: string;
  /** 建议里的名字；菜单没有打开时是 null */
  menu: string[] | null;
  highlighted: string;
  menuStatus: string;
  notice: string;
  session: string;
  sent: { text: string; documents: unknown[]; attachments: { name: string }[] } | null;
  files: string[];
}

const look = (judge: JudgePage): Promise<Snapshot> =>
  judge.page.run(() => {
    // 切走会话时，正在发送的编辑器可能还留在页面里，只看得见的那一个才算
    const editor = [...document.querySelectorAll('.editor')].find((one) => one.checkVisibility());
    const panel = editor?.closest('section') ?? document;
    const list = panel.querySelector('.suggestions:not([hidden])');
    const sent = document.querySelector('[aria-label="发出的请求"] pre')?.textContent;
    const lines = (node: Node): string => {
      if (node.nodeName === 'BR') return '\n';
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
      return [...node.childNodes].map(lines).join('');
    };
    return {
      text: editor ? lines(editor).trim() : '',
      menu:
        list && [...list.querySelectorAll('[role=option] strong')].map((item) => item.textContent),
      highlighted: list?.querySelector('[aria-selected=true] strong')?.textContent ?? '',
      menuStatus: list?.querySelector('[role=status]')?.textContent ?? '',
      notice: panel.querySelector('.actions [role=status]')?.textContent ?? '',
      session: document.querySelector('nav [aria-current]')?.textContent ?? '',
      sent: sent ? (JSON.parse(sent) as Snapshot['sent']) : null,
      files: [...panel.querySelectorAll('[aria-label="附件"] li')].map(
        (item) => item.firstChild?.textContent ?? '',
      ),
    };
  });

const sayMenu = ({ menu, text }: Snapshot) =>
  menu ? `建议是：${menu.join('、') || '一条也没有'}` : `没有打开菜单，输入框里是「${text}」`;
const saySent = ({ sent, text, notice }: Snapshot) =>
  `${sent ? `发出了「${sent.text}」` : '没有发送'}，输入框里是「${text}」${notice ? `，提示是「${notice}」` : ''}`;

const focusEditor = (judge: JudgePage) =>
  judge.page.run(() =>
    [...document.querySelectorAll<HTMLElement>('.editor')]
      .find((one) => one.checkVisibility())!
      .focus(),
  );

async function openPage(judge: JudgePage) {
  await judge.page.goto(judge.url);
  await judge.expect(
    { did: '打开页面', expected: '出现输入框', look: 'src/session/Composer.tsx' },
    () => judge.page.run(() => Boolean(document.querySelector('.editor'))),
    Boolean,
    () => `没有出现。页面上的报错：${judge.page.problems[0]?.split('\n')[0] ?? '没有'}`,
  );
  await focusEditor(judge);
}

async function clearEditor(judge: JudgePage) {
  await judge.page.press('Escape');
  await judge.page.press('a', command);
  await judge.page.press('Backspace');
}

async function expectSent(judge: JudgePage, did: string, text: string, where: string) {
  // 换行可以写成 Markdown 的硬换行，显示出来一样就行
  return judge.expect(
    { did, expected: `发出「${text}」`, look: where },
    () => look(judge),
    ({ sent }) => sent?.text === text || (sent !== null && readMarkdown(sent.text).shown === text),
    saySent,
  );
}

requirement('中文句子里输入 @ 就出现建议，邮箱、网址和「元/晚」里的符号不触发', async (judge) => {
  await openPage(judge);
  const where = judge.where(trigger, 'function findTerm');
  const names = ['核对住宿标准', '起草差旅通知'];
  const cases: { typed: string; right?: string; menu: string[] | null }[] = [
    { typed: '请核对@差旅', menu: ['差旅制度 v2', '差旅制度 v1'] },
    { typed: '依据（@福利', menu: ['福利制度 v1'] },
    { typed: '请核对@差旅', right: '里的住宿上限', menu: ['差旅制度 v2', '差旅制度 v1'] },
    { typed: '@差旅', right: 'abc', menu: null },
    { typed: '发给 ops@差旅', menu: null },
    { typed: '发给 lin.wu@', menu: null },
    { typed: '每晚 650 元/', menu: null },
    { typed: '见 https:/', menu: null },
    { typed: '/', menu: names },
    { typed: '杭州 /核对', menu: ['核对住宿标准'] },
  ];
  for (const { typed, right = '', menu } of cases) {
    if (right) {
      await judge.page.type(right);
      for (let left = right.length; left > 0; left--) await judge.page.press('ArrowLeft');
    }
    await judge.page.type(typed);
    await judge.expect(
      {
        did: right ? `在「${right}」前面输入「${typed}」` : `输入「${typed}」`,
        expected: menu ? `出现建议：${menu.join('、')}` : '不打开菜单',
        look: where,
      },
      () => look(judge),
      (now) =>
        now.text === typed + right &&
        (menu === null
          ? now.menu === null
          : menu.every((name) => now.menu?.includes(name)) &&
            (menu === names || now.menu?.length === menu.length)),
      sayMenu,
    );
    await clearEditor(judge);
  }
  await pasteInto(judge, { 'text/plain': '小林说：请核对@差旅' });
  const pasted = await look(judge);
  if (pasted.menu || pasted.text !== '小林说：请核对@差旅')
    fail({
      did: '粘贴一句现成的话「小林说：请核对@差旅」',
      expected: '文字进输入框，不打开菜单',
      actual: sayMenu(pasted),
      look: judge.where(paste, 'export function registerPaste'),
    });
});

requirement(
  '菜单打开时回车选中建议、Esc 只关菜单，菜单关着时回车发送、Shift 加回车换行',
  async (judge) => {
    const { page } = judge;
    const enter = judge.where(keys, 'KEY_ENTER_COMMAND,');
    await openPage(judge);
    await page.type('核对@');
    await page.press('ArrowDown');
    await page.press('ArrowDown');
    await page.press('ArrowUp');
    await judge.expect(
      {
        did: '输入「核对@」，按两次方向键下、一次方向键上',
        expected: '高亮停在第二条「差旅制度 v1」',
        look: `${judge.where(keys, 'KEY_ARROW_DOWN_COMMAND,')}；${judge.where(keys, 'KEY_ARROW_UP_COMMAND,')}`,
      },
      () => look(judge),
      ({ highlighted }) => highlighted === '差旅制度 v1',
      (now) => `${sayMenu(now)}，高亮的是「${now.highlighted}」`,
    );
    await page.press('Enter');
    await judge.expect(
      { did: '按回车', expected: '换成引用「@差旅制度 v1」，不发送，也不换行', look: enter },
      () => look(judge),
      (now) => now.text === '核对@差旅制度 v1' && now.menu === null && !now.sent && !now.notice,
      saySent,
    );
    // 手还没有抬起来，系统接着送来的重复按键
    await page.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      autoRepeat: true,
    });
    await page.settle();
    const held = await look(judge);
    if (held.sent || held.notice || held.text !== '核对@差旅制度 v1')
      fail({
        did: '选中建议的那次回车按住没有松开',
        expected: '重复的按键不发送，也不换行',
        actual: saySent(held),
        look: enter,
      });
    await page.keyUp('Enter');
    await page.type(' /');
    await page.press('Escape');
    await judge.expect(
      {
        did: '输入「 /」打开命令菜单，按 Esc',
        expected: '菜单关闭，文字都还在',
        look: judge.where(keys, 'KEY_ESCAPE_COMMAND,'),
      },
      () => look(judge),
      ({ menu, text }) => menu === null && text === '核对@差旅制度 v1  /',
      sayMenu,
    );
    await page.press('Enter', 'Shift');
    await page.type('住宿');
    await judge.expect(
      { did: '按 Shift 加回车，再输入「住宿」', expected: '换行，没有发送', look: enter },
      () => look(judge),
      ({ text, sent }) => text === '核对@差旅制度 v1  /\n住宿' && !sent,
      saySent,
    );
    await page.press('Enter');
    await expectSent(judge, '菜单关着时按回车', '核对@差旅制度 v1  /\n住宿', enter);
  },
);

requirement('拼音选字时的方向键和回车都归输入法，上屏之后才按新内容匹配', async (judge) => {
  const { page } = judge;
  const where = judge.where(keys, 'KEY_DOWN_COMMAND,');
  await openPage(judge);
  const compose = async (text: string) => {
    await page.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
    await page.settle();
  };
  /** 输入法用掉的按键，浏览器报给页面的 keyCode 是 229 */
  const imeKey = async (key: string) => {
    for (const type of ['rawKeyDown', 'keyUp'])
      await page.send('Input.dispatchKeyEvent', {
        type,
        key,
        code: key,
        windowsVirtualKeyCode: 229,
      });
    await page.settle();
  };

  await page.type('核对@');
  await judge.expect(
    { did: '输入「核对@」', expected: '打开菜单', look: judge.where(trigger, 'function findTerm') },
    () => look(judge),
    ({ menu }) => (menu?.length ?? 0) > 1,
    sayMenu,
  );
  await compose("chai'lv");
  await imeKey('ArrowDown');
  await imeKey('Enter');
  const during = await look(judge);
  if (during.menu || during.sent || during.notice || !during.text.startsWith("核对@chai'lv"))
    fail({
      did: '用拼音输入「chai lv」，选字时按方向键和回车',
      expected: '菜单先关着，既不选中建议也不发送',
      actual: `${sayMenu(during)}；${saySent(during)}`,
      look: where,
    });
  await page.type('差旅');
  await judge.expect(
    { did: '选好「差旅」上屏', expected: '按「差旅」重新匹配', look: where },
    () => look(judge),
    ({ menu, text }) => text === '核对@差旅' && menu?.join() === '差旅制度 v2,差旅制度 v1',
    sayMenu,
  );
  await imeKey('Enter');
  const after = await look(judge);
  if (after.text !== '核对@差旅' || after.sent || after.notice)
    fail({
      did: '上屏之后，收到输入法留下的那次回车（isComposing 已经是 false，keyCode 是 229）',
      expected: '不选中建议，也不发送',
      actual: saySent(after),
      look: where,
    });
  await page.press('Enter');
  await judge.expect(
    { did: '再按一次普通的回车', expected: '选中「差旅制度 v2」', look: where },
    () => look(judge),
    ({ text }) => text === '核对@差旅制度 v2',
    saySent,
  );
});

const travel = (version: number) => ({ kbId: 'travel', docId: 'expense-policy', version });

requirement('引用带着文档版本发出，手打的同名文字只是正文', async (judge) => {
  const { page } = judge;
  const where = `${judge.where(reference, 'function $createReference')}；${judge.where(reference, 'const $referencedIds')}`;
  await openPage(judge);
  await page.type('@差旅');
  await page.press('Enter');
  await page.type('@差旅');
  await page.press('Enter');
  await page.type('请核对。旧版是 @差旅制度 v1');
  await page.press('Enter');
  const text = '@差旅制度 v2 @差旅制度 v2 请核对。旧版是 @差旅制度 v1';
  const { sent } = await expectSent(
    judge,
    '从菜单引用两次 v2，再手打「@差旅制度 v1」，按回车',
    text,
    where,
  );
  if (JSON.stringify(sent!.documents) !== JSON.stringify([travel(2)]))
    fail({
      did: '看发出的请求里的 documents',
      expected: `只有一份 ${JSON.stringify(travel(2))}`,
      actual: JSON.stringify(sent!.documents),
      look: where,
    });

  await page.type('按@差旅');
  await page.press('ArrowDown');
  await page.press('Enter');
  await page.press('Backspace');
  await page.press('Backspace');
  await judge.expect(
    {
      did: '输入「按」，引用 v1，按两次退格（第一次删掉后面的空格）',
      expected: '引用整个删掉，只剩「按」',
      look: judge.where(reference, 'function $createReference'),
    },
    () => look(judge),
    ({ text }) => text === '按',
    ({ text }) => `输入框里是「${text}」`,
  );
  await page.type('@差旅');
  await page.press('Enter');
  const middle = await page.run(() => {
    const label = [...document.querySelectorAll('.editor span')].find(
      ({ textContent }) => textContent === '@差旅制度 v2',
    );
    const box = label?.getBoundingClientRect();
    return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
  });
  if (middle) await page.click(middle);
  await page.type('住宿');
  await judge.expect(
    {
      did: '用鼠标点「@差旅制度 v2」标签的中间，输入「住宿」',
      expected: '文字落在标签的一侧，标签还在',
      look: judge.where(caret, 'export function keepCaretOutside'),
    },
    () => look(judge),
    ({ text }) => text.includes('住宿') && text.includes('@差旅制度 v2'),
    ({ text }) => `输入框里是「${text}」`,
  );
});

requirement('引用的文档改名后标签跟着换，被删除或没有权限时标出来并拦下发送', async (judge) => {
  const { page } = judge;
  const { catalog } = services.get(judge)!;
  const paint = judge.where(states, 'function paint');
  await openPage(judge);
  await page.type('按@差旅');
  await page.press('Enter');
  await page.type('和@福利');
  await page.press('Enter');
  catalog['expense-policy/2']!.label = '差旅与报销制度 v2';
  catalog['welfare-policy/1']!.state = 'forbidden';
  await page.press('Enter');
  /** 引用标签的样子：颜色、背景、删除线、提示 */
  const looks = () =>
    page.run(() => {
      const spans = [...document.querySelectorAll<HTMLElement>('.editor span')];
      const read = (label: string) => {
        const span = spans.find(({ textContent }) => textContent === label);
        if (!span) return `没有找到「${label}」`;
        const { color, backgroundColor, textDecorationLine } = getComputedStyle(span);
        return `${color} ${backgroundColor} ${textDecorationLine}`;
      };
      return { good: read('@差旅与报销制度 v2'), bad: read('@福利制度 v1') };
    });
  const isMarked = ({ good, bad }: { good: string; bad: string }) =>
    good.startsWith('rgb') && bad.startsWith('rgb') && good !== bad;
  await judge.expect(
    {
      did: '引用两份文档之后，差旅制度改了名，福利制度收回了权限，按回车',
      expected: '标签换成「@差旅与报销制度 v2」，福利制度的标签样子不同',
      look: paint,
    },
    looks,
    isMarked,
    ({ good, bad }) => `差旅制度：${good}。福利制度：${bad}`,
  );
  const reason = await page.run(() => {
    const label = [...document.querySelectorAll<HTMLElement>('.editor span')].find(
      ({ textContent }) => textContent === '@福利制度 v1',
    );
    return label ? [label.title, label.ariaLabel, label.ariaDescription].join('') : '';
  });
  if (!reason.includes('权限'))
    fail({
      did: '鼠标移到福利制度的标签上',
      expected: '说明原因：没有权限',
      actual: reason ? `说明是「${reason}」` : '没有说明',
      look: paint,
    });
  const blocked = await look(judge);
  if (blocked.sent || !blocked.notice.includes('福利制度'))
    fail({
      did: '引用里有一份没有权限，按回车发送',
      expected: '不发送，提示里说出是哪一份',
      actual: saySent(blocked),
      look: judge.where(composer, 'async function send'),
    });

  await page.press('Backspace');
  await page.press('Backspace');
  await page.press('z', command);
  await page.press('z', command);
  await judge.expect(
    { did: '删掉福利制度的标签，再撤销回来', expected: '回来的标签仍然标着不能用', look: paint },
    looks,
    isMarked,
    ({ good, bad }) => `差旅制度：${good}。福利制度：${bad}`,
  );
  await page.press('Backspace');
  await page.press('Backspace');
  await page.press('Backspace');
  await page.press('Enter');
  const { sent } = await expectSent(
    judge,
    '删掉福利制度，按回车',
    '按@差旅与报销制度 v2',
    `${paint}；${judge.where(reference, 'const $referencedIds')}`,
  );
  if (JSON.stringify(sent!.documents) !== JSON.stringify([travel(2)]))
    fail({
      did: '看发出的请求里的 documents',
      expected: `只有 ${JSON.stringify(travel(2))}`,
      actual: JSON.stringify(sent!.documents),
      look: judge.where(reference, 'const $referencedIds'),
    });
});

interface DraftKeys {
  draftKey: (account: string, module: string, ...object: string[]) => string;
  parseDraftKey: (key: string) => { account: string; module: string; object: string[] } | null;
}

/** 键的写法全工作台共用，直接调用函数来查。旧键能不能分清是谁的也在这里查 */
async function checkDraftKeys(judge: JudgePage) {
  const { draftKey, parseDraftKey } = (await import(join(target, draftKeys))) as DraftKeys;
  const say = (run: () => unknown) => {
    try {
      return JSON.stringify(run()) ?? 'undefined';
    } catch (error) {
      return `抛出异常：${String(error)}`;
    }
  };
  const write = judge.where(draftKeys, 'function draftKey');
  const read = judge.where(draftKeys, 'function parseDraftKey');
  const odd = { account: 'a:b/c', module: 'chat', object: ['50%'] };
  const same = (did: string, run: () => unknown, expected: unknown, where: string) => {
    if (say(run) !== JSON.stringify(expected))
      fail({ did, expected: JSON.stringify(expected), actual: say(run), look: where });
  };
  same(
    '账号 a:b/c、会话 50%，写成键再拆开',
    () => parseDraftKey(draftKey(odd.account, odd.module, ...odd.object)),
    odd,
    `${write}；${read}`,
  );
  same(
    '拆开早先的键 workbench:draft:lin:50% 和 workbench:draft:lin:a/b/c',
    () => ['lin:50%', 'lin:a/b/c'].map((rest) => parseDraftKey(`workbench:draft:${rest}`)),
    [null, null],
    read,
  );
  const { oldDraftKey, addBroken, readBroken } = (await import(join(target, draftSlots))) as {
    oldDraftKey?: (key: string) => string | null;
    addBroken?: (key: string, raw: string) => void;
    readBroken?: (key: string) => string[];
  };
  if (oldDraftKey)
    same(
      '账号 a:b 的会话 c，和账号 a 的会话 b:c，找各自的旧键',
      () => [oldDraftKey(draftKey('a:b', 'chat', 'c')), oldDraftKey(draftKey('a', 'chat', 'b:c'))],
      [null, null],
      judge.where(draftSlots, 'function oldDraftKey'),
    );
  if (!addBroken || !readBroken) return;
  class MemoryStorage {
    [key: string]: unknown;
    getItem(key: string) {
      return Object.hasOwn(this, key) ? this[key] : null;
    }
    setItem(key: string, value: string) {
      this[key] = value;
    }
    removeItem(key: string) {
      delete this[key];
    }
  }
  vi.stubGlobal('localStorage', new MemoryStorage());
  try {
    same(
      '草稿坏了 5 次，看另存的原文',
      () => {
        ['1', '2', '3', '4', '5'].forEach((raw) => addBroken('a', raw));
        return readBroken('a');
      },
      ['3', '4', '5'],
      judge.where(draftSlots, 'function addBroken'),
    );
  } finally {
    vi.unstubAllGlobals();
  }
}

requirement('草稿按会话自动保存，刷新和切换后恢复，读不出来的草稿保留原文', async (judge) => {
  const { page } = judge;
  const save = judge.where(drafts, 'function attachDraft');
  const restore = judge.where(drafts, 'function restore');
  await openPage(judge);
  await page.type('杭州按@差旅');
  await page.press('ArrowDown');
  await page.press('Enter');
  await openPage(judge);
  await checkDraftKeys(judge);
  const newKey = 'workbench:draft:lin/chat/hangzhou';
  const saved = await page.run((key: string) => localStorage.getItem(key), newKey);
  if (saved === null)
    fail({
      did: '引用 v1 之后马上刷新页面，看 localStorage 里的键',
      expected: `账号 lin、会话 hangzhou 的草稿存在 ${newKey}`,
      actual: `现有的键：${(await page.run(() => Object.keys(localStorage))).join('、') || '一个也没有'}`,
      look: `${judge.where(draftKeys, 'function draftKey')}；${save}`,
    });
  await judge.expect(
    {
      did: '引用 v1 之后马上刷新页面',
      expected: '草稿还在',
      look: `${save}；${restore}`,
    },
    () => look(judge),
    ({ text }) => text === '杭州按@差旅制度 v1',
    ({ text }) => `输入框里是「${text}」`,
  );
  await judge.click('年会报销');
  await focusEditor(judge);
  await page.type('年会预算');
  const other = await look(judge);
  if (other.text !== '年会预算')
    fail({
      did: '切到「年会报销」，输入「年会预算」',
      expected: '这个会话从空白开始',
      actual: `输入框里是「${other.text}」`,
      look: save,
    });
  await judge.click('杭州出差核对');
  await judge.expect(
    { did: '马上切回「杭州出差核对」', expected: '还是杭州那份草稿', look: `${save}；${restore}` },
    () => look(judge),
    ({ text }) => text === '杭州按@差旅制度 v1',
    ({ text }) => `输入框里是「${text}」`,
  );
  await judge.click('年会报销');
  await judge.expect(
    { did: '再切到「年会报销」', expected: '刚才的「年会预算」还在', look: save },
    () => look(judge),
    ({ text }) => text === '年会预算',
    ({ text }) => `输入框里是「${text}」`,
  );
  await judge.click('杭州出差核对');
  await focusEditor(judge);
  await page.press('Enter');
  const { sent } = await expectSent(judge, '发送恢复的草稿', '杭州按@差旅制度 v1', restore);
  if (JSON.stringify(sent!.documents) !== JSON.stringify([travel(1)]))
    fail({
      did: '看恢复的草稿发出的 documents',
      expected: JSON.stringify([travel(1)]),
      actual: JSON.stringify(sent!.documents),
      look: restore,
    });

  // 升级之前留下的旧键、旧格式。新键里那一份恰好是坏的
  const oldKey = 'workbench:draft:lin:hangzhou';
  const oldBroken = '{"format":9999}';
  await openPage(judge);
  await page.run(
    (now: string, old: string, raw: string, broken: string) => {
      const { editor } = JSON.parse(raw) as { editor: unknown };
      localStorage.setItem(now, '写坏的新草稿');
      localStorage.setItem(old, JSON.stringify({ format: 1, editor }));
      localStorage.setItem(`${old}:broken`, broken);
    },
    newKey,
    oldKey,
    saved,
    oldBroken,
  );
  await openPage(judge);
  const open = `${judge.where(drafts, 'function openDraft')}；${judge.where(draftSlots, 'function oldDraftKey')}`;
  await judge.expect(
    {
      did: '新键里的草稿是坏的，旧键里还有一份格式 1 的，打开页面',
      expected: '恢复旧键里的那一份，坏的原文显示在页面上',
      look: open,
    },
    async () => ({
      now: await look(judge),
      shown: await page.run(() => document.body.textContent.includes('写坏的新草稿')),
    }),
    ({ now, shown }) => now.text === '杭州按@差旅制度 v1' && shown,
    ({ now, shown }) => `输入框里是「${now.text}」，${shown ? '显示了' : '没有显示'}坏的原文`,
  );
  const untouched = await page.run((old: string) => localStorage.getItem(old), oldKey);
  if (untouched === null)
    fail({
      did: '恢复旧键里的草稿之后，什么都没有改',
      expected: '旧键还在：新内容写进新键之后才能删',
      actual: '旧键已经删了，这时关掉页面，草稿就没有了',
      look: `${judge.where(drafts, 'function save')}；${open}`,
    });
  await page.type('改');
  await openPage(judge);
  await judge.expect(
    {
      did: '在恢复出来的旧草稿里改一个字，再刷新',
      expected: '改过的内容在新键里，旧键删掉，旧的 :broken 那份没有动',
      look: `${judge.where(drafts, 'function save')}；${open}`,
    },
    async () => ({
      now: await look(judge),
      kept: await page.run(
        (old: string) => [localStorage.getItem(old), localStorage.getItem(`${old}:broken`)],
        oldKey,
      ),
    }),
    ({ now, kept }) =>
      /^杭州按@差旅制度 v1.*改|^改杭州按/.test(now.text) &&
      kept[0] === null &&
      kept[1] === oldBroken,
    ({ now, kept }) =>
      `输入框里是「${now.text}」，旧键${kept[0] === null ? '删掉了' : '还在'}，旧的坏草稿${kept[1] === oldBroken ? '没有动' : '变了'}`,
  );

  await page.run(
    (old: string, raw: string) => localStorage.setItem(old, raw),
    oldKey,
    JSON.stringify({ format: 1, editor: (JSON.parse(saved) as { editor: unknown }).editor }),
  );
  await openPage(judge);
  await page.press('Enter');
  await judge.expect(
    { did: '新旧两个键里都有好的草稿，打开之后发送', expected: '发出去，输入框变空', look: open },
    () => look(judge),
    ({ sent: now, text }) => Boolean(now) && text === '',
    saySent,
  );
  await openPage(judge);
  const again = await look(judge);
  if (again.text)
    fail({
      did: '新旧两个键里都有好的草稿，发送之后刷新',
      expected: '两个键都清掉，输入框是空的',
      actual: `输入框里又是「${again.text}」`,
      look: judge.where(drafts, 'function save'),
    });

  await page.run(
    (now: string, old: string, raw: string) => {
      localStorage.setItem(now, raw);
      localStorage.setItem(old, '写坏的旧草稿');
    },
    newKey,
    oldKey,
    saved,
  );
  await openPage(judge);
  await page.press('Enter');
  await expectSent(judge, '新键好、旧键坏，打开之后发送', '杭州按@差旅制度 v1', open);
  await openPage(judge);
  await judge.expect(
    {
      did: '新键里的草稿是好的，旧键里的是坏的，发送之后刷新',
      expected: '输入框是空的；旧键里的原文没有给用户看过，另存一份并显示出来，不能直接删掉',
      look: judge.where(drafts, 'function clearDraft'),
    },
    async () => ({
      now: await look(judge),
      shown: await page.run(() => document.body.textContent.includes('写坏的旧草稿')),
    }),
    ({ now, shown }) => now.text === '' && shown,
    ({ now, shown }) => `输入框里是「${now.text}」，${shown ? '显示了' : '没有显示'}旧草稿的原文`,
  );

  /** 改掉「年会报销」存下的那一份，返回改过的内容。text 是它里面的一段正文 */
  const rewrite = async (text: string, change: 'cut' | 'version') => {
    const raw = await page.run(
      (wanted: string, how: string) => {
        const key = Object.keys(localStorage).find((name) =>
          localStorage.getItem(name)!.includes(wanted),
        );
        if (!key) return null;
        const old = localStorage.getItem(key)!;
        const next =
          how === 'cut'
            ? old.slice(0, old.indexOf(wanted) + wanted.length)
            : old.replace(/("(?:format|version)":)\d+(?=[,}])/, '$19999');
        localStorage.setItem(key, next);
        return next;
      },
      text,
      change,
    );
    if (raw === null)
      fail({
        did: `在 localStorage 里找「${text}」`,
        expected: '能找到这份草稿',
        actual: '没有找到',
        look: save,
      });
    return raw;
  };
  const expectShown = (did: string, text: string, raws: string[]) =>
    judge.expect(
      {
        did,
        expected: `输入框里是「${text}」，${raws.length} 份坏草稿的原文都显示在页面上`,
        look: `${restore}；${judge.where(drafts, 'function openDraft')}`,
      },
      async () => ({
        now: await look(judge),
        shown: await page.run(
          (all: string[]) => all.map((raw) => document.body.textContent.includes(raw)),
          raws,
        ),
      }),
      ({ now, shown }) => now.text === text && shown.every(Boolean),
      ({ now, shown }) =>
        `输入框里是「${now.text}」，显示了 ${shown.filter(Boolean).length} 份原文`,
    );
  // 只打开，不改。别的标签页这时存了新内容
  await judge.click('年会报销');
  await page.run(() => {
    const key = Object.keys(localStorage).find((name) =>
      localStorage.getItem(name)!.includes('年会预算'),
    );
    if (key) localStorage.setItem(key, localStorage.getItem(key)!.replace('年会预算', '年会开支'));
  });
  await openPage(judge);
  await judge.click('年会报销');
  await judge.expect(
    {
      did: '打开草稿但没有改，另一个标签页存了「年会开支」，然后刷新',
      expected: '显示「年会开支」，没有被这一页的旧内容盖掉',
      look: save,
    },
    () => look(judge),
    ({ text }) => text === '年会开支',
    ({ text }) => `输入框里是「${text}」`,
  );

  // 存下的内容截掉一半，模拟写坏的草稿
  const first = await rewrite('年会开支', 'cut');
  await openPage(judge);
  await judge.click('年会报销');
  await focusEditor(judge);
  await page.type('重新写');
  await openPage(judge);
  await judge.click('年会报销');
  await expectShown('草稿被写坏之后重新打开，写了几个字，再刷新', '重新写', [first]);

  const second = await rewrite('重新写', 'version');
  if (second.includes('9999')) {
    await openPage(judge);
    await judge.click('年会报销');
    await expectShown('把草稿的格式版本改成没见过的 9999，再打开', '', [first, second]);
  }

  await focusEditor(judge);
  await page.type('第三份');
  await openPage(judge);
  // 存储写满，草稿又是坏的
  const third = await rewrite('第三份', 'cut');
  await page.beforeLoad(`Storage.prototype.setItem = () => {
    throw new DOMException('写满了', 'QuotaExceededError');
  };`);
  await openPage(judge);
  await judge.click('年会报销');
  await judge.expect(
    {
      did: '本机存储已经写满，这时打开一份读不出来的草稿',
      expected: '页面还能用，坏草稿的原文显示出来，localStorage 里的那一份没有动',
      look: judge.where(drafts, 'function openDraft'),
    },
    () =>
      page.run(
        (raw: string) => ({
          editor: Boolean(document.querySelector('.editor')),
          shown: document.body.textContent.includes(raw),
          kept: Object.values(localStorage).some((value) => value === raw),
        }),
        third,
      ),
    ({ editor, shown, kept }) => editor && shown && kept,
    ({ editor, shown, kept }) =>
      editor
        ? `${shown ? '显示了' : '没有显示'}原文，localStorage 里${kept ? '还在' : '没有了'}`
        : '整个页面都没了',
  );
  await judge.click('杭州出差核对');
  await focusEditor(judge);
  await page.type('存不下的字');
  await judge.expect(
    { did: '存储写满时接着打字', expected: '提示草稿没有存下来', look: save },
    () => look(judge),
    ({ notice }) => /没有?存|存不/.test(notice),
    ({ notice }) => (notice ? `提示是「${notice}」` : '没有提示'),
  );
});

requirement('核对引用时内容不再变，中途切走会话也能发完，草稿跟着清掉', async (judge) => {
  const { page } = judge;
  const service = services.get(judge)!;
  const send = judge.where(composer, 'async function send');
  await openPage(judge);
  /** 按回车，核对请求发出之后扣着不回答。返回放行的函数 */
  const pressAndHold = async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    service.holdCheck = promise;
    const before = service.checks;
    await page.press('Enter');
    await judge.expect(
      { did: '带着引用按回车', expected: '先向服务端核对引用', look: send },
      () => Promise.resolve(service.checks),
      (count) => count > before,
      () => '没有发出核对请求',
    );
    return resolve;
  };

  await page.type('按@差旅');
  await page.press('Enter');
  await pasteInto(judge, {}, [{ name: '行程.pdf', type: 'application/pdf', size: 1024 }]);
  const release = await pressAndHold();
  await page.run(() =>
    document.querySelector<HTMLButtonElement>('[aria-label="移除 行程.pdf"]')?.click(),
  );
  const held = (await look(judge)).files.includes('行程.pdf');
  const editable = await page.run(
    () => document.querySelector<HTMLElement>('.editor')!.isContentEditable,
  );
  await page.type('和@福利');
  await pasteInto(judge, {}, [{ name: '发票.png', type: 'image/png', size: 2048 }]);
  release();
  const { sent, files, text } = await expectSent(
    judge,
    '核对还没有结果时，接着打字、粘贴一张图片',
    '按@差旅制度 v2',
    send,
  );
  const sentFiles = sent!.attachments.map(({ name }) => name);
  if (sentFiles.includes('行程.pdf') !== held)
    fail({
      did: '核对还没有结果时，点附件「行程.pdf」的「移除」，然后发送完成',
      expected: '这段时间附件不能动；或者移除之后就不再发出',
      actual: held ? '页面上还有这个附件，却没有发出' : '附件从页面上移除了，却还是发了出去',
      look: judge.where(composer, '移除 $'),
    });
  const lost = !text.includes('和@福利') || !files.includes('发票.png');
  if (editable && lost && !sentFiles.includes('发票.png'))
    fail({
      did: '核对还没有结果时，接着打字、粘贴一张图片，然后发送完成',
      expected: '这段时间编辑器只读；或者新加的内容留在输入框里',
      actual: `编辑器还能改，发完以后输入框里是「${text}」，附件有 ${files.length} 个`,
      look: send,
    });

  await openPage(judge);
  await page.type('杭州两晚@差旅');
  await page.press('Enter');
  const finish = await pressAndHold();
  await judge.click('年会报销');
  await focusEditor(judge);
  await page.type('年会');
  finish();
  await judge.passTimers(100);
  await page.type('预算');
  const other = await look(judge);
  if (other.text !== '年会预算')
    fail({
      did: '发送还没有完成就切到「年会报销」，打「年会」，发完之后接着打「预算」',
      expected: '两次的字都在「年会报销」里，光标没有被抢走',
      actual: `输入框里是「${other.text}」`,
      look: send,
    });
  await judge.click('杭州出差核对');
  const back = `${send}；${judge.where('src/App.tsx', '<Composer')}；${judge.where(drafts, 'function attachDraft')}`;
  await judge.expect(
    { did: '再切回「杭州出差核对」', expected: '消息已经发出，输入框是空的', look: back },
    () => look(judge),
    (now) => now.sent?.text === '杭州两晚@差旅制度 v2' && now.text === '',
    saySent,
  );
  await openPage(judge);
  const reopened = await look(judge);
  if (reopened.text)
    fail({
      did: '刷新页面',
      expected: '发过的草稿不再出现',
      actual: `输入框里又是「${reopened.text}」，再按一次回车就重复发送`,
      look: back,
    });
});

type FileSpec = { name: string; type: string; size: number };

/** 用页面自己的剪贴板对象派发粘贴事件，和浏览器派发的是同一种事件 */
const pasteInto = async (
  judge: JudgePage,
  data: Record<string, string>,
  files: FileSpec[] = [],
) => {
  await judge.page.run(
    (texts: Record<string, string>, specs: FileSpec[]) => {
      const clipboardData = new DataTransfer();
      for (const [type, text] of Object.entries(texts)) clipboardData.setData(type, text);
      for (const { name, type, size } of specs)
        clipboardData.items.add(new File([new Uint8Array(size)], name, { type }));
      [...document.querySelectorAll('.editor')]
        .find((one) => one.checkVisibility())!
        .dispatchEvent(
          new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
    },
    data,
    files,
  );
  await judge.page.settle();
};

requirement('在编辑器里剪切再粘贴引用还在，别处伪造的引用只当文字', async (judge) => {
  const { page } = judge;
  const copy = judge.where(paste, 'function $copyPieces');
  const own = judge.where(paste, 'function $createPiece');
  await openPage(judge);
  await page.type('先看@差旅');
  await page.press('Enter');
  await page.press('Enter', 'Shift');
  await page.type('再核对');
  await page.press('a', command);
  const take = async (kind: string) => {
    const data = await page.run((type: string) => {
      const clipboardData = new DataTransfer();
      document
        .querySelector('.editor')!
        .dispatchEvent(
          new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }),
        );
      return Object.fromEntries(
        clipboardData.types.map((name) => [name, clipboardData.getData(name)]),
      );
    }, kind);
    await page.settle();
    return data;
  };
  const copied = await take('copy');
  const clip = await take('cut');
  const plain = clip['text/plain'];
  const cut = await look(judge);
  if (cut.text !== '' || plain !== '先看@差旅制度 v2 \n再核对')
    fail({
      did: '全选后剪切',
      expected: '输入框变空，剪贴板的 text/plain 是完整的文字，可以贴到别的软件里',
      actual: `输入框里是「${cut.text}」，text/plain 是「${plain ?? '没有'}」`,
      look: copy,
    });
  const text = '先看@差旅制度 v2 \n再核对';
  for (const [name, data] of [
    ['复制', copied],
    ['剪切', clip],
  ] as const) {
    await openPage(judge);
    await clearEditor(judge);
    await pasteInto(judge, data);
    await page.press('Enter');
    const { sent } = await expectSent(
      judge,
      `把${name}的内容粘贴回来，按回车`,
      text,
      `${copy}；${own}`,
    );
    if (JSON.stringify(sent!.documents) !== JSON.stringify([travel(2)]))
      fail({
        did: `${name}再粘贴之后，看发出的 documents`,
        expected: `引用还在：${JSON.stringify([travel(2)])}`,
        actual: JSON.stringify(sent!.documents),
        look: `${copy}；${own}`,
      });
  }

  // 编号换成目录里没有的，标签换成冒充的，其余格式和编辑器自己写的一样
  const forge = (id: string, label: string) =>
    Object.fromEntries(
      Object.entries(clip).map(([type, value]) => [
        type,
        value.replaceAll('expense-policy/2', id).replaceAll('差旅制度 v2', label),
      ]),
    );
  await pasteInto(judge, forge('secret-plan/9', '机密方案'));
  await pasteInto(judge, forge('expense-policy/1', '差旅制度 v9'));
  const pasted = await look(judge);
  if (pasted.text.includes('v9'))
    fail({
      did: '粘贴一份伪造的内容：引用编号是真的 v1，标签写成「差旅制度 v9」',
      expected: '按目录里的名字显示成「差旅制度 v1」',
      actual: `输入框里是「${pasted.text}」`,
      look: own,
    });
  await page.press('Enter');
  const forged = await judge.expect(
    { did: '粘贴两份伪造的剪贴板内容，按回车', expected: '能发出去', look: own },
    () => look(judge),
    ({ sent: now }) => Boolean(now?.text.includes('机密方案')),
    saySent,
  );
  const documents = JSON.stringify(forged.sent!.documents);
  if (documents !== JSON.stringify([travel(1)]))
    fail({
      did: '粘贴两份伪造的引用，一份编号不在目录里，一份编号是真的，然后发送',
      expected: `目录里没有的只当文字，documents 是 ${JSON.stringify([travel(1)])}`,
      actual: `正文是「${forged.sent!.text}」，documents 是 ${documents}`,
      look: own,
    });
});

requirement('粘贴网页内容只留白名单里的结构，脚本、事件属性和危险链接进不来', async (judge) => {
  const { page, server } = judge;
  const where = judge.where(richText, 'function htmlToText');
  await openPage(judge);
  await pasteInto(judge, {
    'text/plain': '住宿标准 点这里或看制度 杭州 广州',
    'text/html': `<meta charset="utf-8"><style>p{color:red}</style>
      <h2 onclick="window.hacked=1">住宿标准</h2>
      <p onmouseover="window.hacked=1">点<a href="javascript:window.hacked=1">这里</a>或看<a href="https://example.com/policy">制度</a></p>
      <img src="/stolen.png" onerror="window.hacked=1"><script>window.hacked=1</script>
      <ul><li>杭州</li><li><b>广州</b></li></ul>`,
  });
  // 同一个页面里后发的图片请求失败时，前面那张的结果一定已经出来了
  await page.run(
    () =>
      new Promise<void>((done) => {
        const image = new Image();
        image.onerror = () => done();
        image.src = '/sentinel.png';
      }),
  );
  await judge.expect(
    {
      did: '粘贴一段网页：标题、一个 javascript: 链接、一个 https 链接、一个列表',
      expected: '标题一行，列表两项各占一行，链接的文字留着，没有样式和脚本',
      look: where,
    },
    () => look(judge),
    ({ text }) => {
      const lines = text.split('\n');
      return (
        lines.some((line) => line.includes('杭州') && !line.includes('广州')) &&
        lines.some((line) => line.includes('住宿标准') && !line.includes('这里')) &&
        text.includes('这里') &&
        text.includes('制度') &&
        !/javascript:|hacked|color:red|onclick|<\w/.test(text)
      );
    },
    ({ text }) => `输入框里是「${text}」`,
  );
  const danger = await page.run(() => ({
    hacked: 'hacked' in window,
    elements: document.querySelectorAll('.editor :is(img, script, style, [onclick])').length,
  }));
  const fetched = await page.run(() =>
    performance.getEntriesByType('resource').some(({ name }) => name.includes('stolen')),
  );
  if (
    danger.hacked ||
    danger.elements ||
    fetched ||
    server.requests.some(({ path }) => path.includes('stolen'))
  )
    fail({
      did: '粘贴的网页带着 <script>、onclick 和 <img src="/stolen.png" onerror>',
      expected: '脚本不运行，图片不请求，页面里没有多出这些元素',
      actual: [
        danger.hacked && '脚本运行了',
        fetched && '请求了图片',
        danger.elements && `多出 ${danger.elements} 个元素`,
      ]
        .filter(Boolean)
        .join('，'),
      look: where,
    });

  await clearEditor(judge);
  await pasteInto(judge, { 'text/plain': '', 'text/html': '<p>只有 HTML 的一段话</p>' });
  await judge.expect(
    { did: '粘贴只有 HTML、没有纯文本的一段话', expected: '文字进输入框', look: where },
    () => look(judge),
    ({ text }) => text.includes('只有 HTML 的一段话'),
    ({ text }) => `输入框里是「${text}」`,
  );

  await clearEditor(judge);
  await pasteInto(judge, {
    'text/plain': 'const limit = 650;\r\n  return limit;',
    'text/html': `<meta charset="utf-8"><div style="color: #333;font-family: Menlo, 'Courier New', monospace;white-space: pre;"><div><span style="color:blue">const</span> limit = 650;</div><div>  return limit;</div></div>`,
  });
  await judge.expect(
    {
      did: '粘贴从代码编辑器复制的两行代码，HTML 里只有颜色',
      expected: '用纯文本那一份，缩进还在，换行统一成 \\n',
      look: `${where}；${judge.where(paste, 'function $paste')}`,
    },
    () => look(judge),
    ({ text }) => text === 'const limit = 650;\n  return limit;',
    ({ text }) => `输入框里是 ${JSON.stringify(text)}`,
  );
  await page.press('Enter');
  const code = await judge.expect(
    { did: '再按回车发送', expected: '能发出去', look: where },
    () => look(judge),
    ({ sent }) => Boolean(sent),
    saySent,
  );
  const { shown } = readMarkdown(code.sent!.text);
  if (!shown.includes('const limit = 650;\n  return limit;'))
    fail({
      did: '发送从代码编辑器复制的两行代码',
      expected: '按 Markdown 显示时还是两行，缩进还在',
      actual: `发出了「${code.sent!.text}」，显示成「${shown}」`,
      look: `${where}；${judge.where(markdown, 'function toMarkdown')}`,
    });
});

interface MarkdownNode {
  type: string;
  url?: string;
  value?: string;
  children?: MarkdownNode[];
}

/** 按 react-markdown 的解析器读一遍：显示出来的文字，和排版以外的节点。链接只看来源 */
function readMarkdown(text: string) {
  const active: string[] = [];
  /** 列表项里的字，和代码块里的字 */
  const inside = { listItem: '', code: '' };
  const visit = ({ type, url, value = '', children = [] }: MarkdownNode): string => {
    if (type === 'link') active.push(URL.canParse(url!) ? new URL(url!).origin : url!);
    else if (/image|html|definition|reference|footnote/i.test(type)) active.push(type);
    // 普通换行显示出来是一个空格，硬换行才是换行
    const words = type === 'text' ? value.replaceAll('\n', ' ') : value;
    const shown = type === 'break' ? '\n' : words + children.map(visit).join('');
    if (type === 'listItem' || type === 'code') inside[type] += shown;
    return /^(paragraph|heading|code)$/.test(type) ? `${shown}\n` : shown;
  };
  const shown = visit(unified().use(remarkParse).use(remarkGfm).parse(text)).trim();
  return { shown, active, inside };
}

requirement('打的字和贴的字都只当文字发出，发出的链接和输入框里的一一对应', async (judge) => {
  const { page } = judge;
  const where = `${judge.where(markdown, 'function writeInline')}；${judge.where(markdown, 'function compose')}`;
  const picture = '![x](https://evil.example/p.png)';
  const script = '[点我](javascript:alert(1))';
  /** links 是发出的内容里应该有的链接，只写来源 */
  const cases: { did: string; typed?: string; html?: string; plain?: string; links?: string[] }[] =
    [
      {
        did: '先打「看这里!」，再粘贴一个链接',
        typed: '看这里!',
        html: '<a href="https://evil.example/p.png">x</a>',
        links: ['https://evil.example'],
      },
      {
        did: '先打「请看：」，再粘贴一段写着 Markdown 图片的代码',
        typed: '请看：',
        html: `<pre>a\n${picture}\n${script}</pre>`,
      },
      { did: '打一张 Markdown 图片和一个 javascript: 链接', typed: `图${picture}和${script}` },
      { did: '打一行像列表的字', typed: '- 每晚 **650** 元' },
      {
        did: '先打「甲」，再粘贴一个标题，和后面紧跟着全角冒号的网址',
        typed: '甲',
        html: '<h2>住宿标准</h2><p>官网 www.a.test：每晚 650 元，备用 https://a.test:端口/a</p>',
      },
      {
        did: '粘贴 JaVaScript: 和 data: 开头的链接',
        html: '<a href="JaVaScript:alert(1)">甲</a><a href="data:text/html,<b>x</b>">乙</a>',
      },
      {
        did: '粘贴的链接，文字里藏着「点我](javascript:alert(1)) [」',
        html: '<a href="https://ok.example">点我](javascript:alert(1)) [</a>',
        links: ['https://ok.example'],
      },
      {
        did: '粘贴的链接，地址里藏着一张图片',
        html: `<a href="https://ok.example/a) ${picture}">点我</a>`,
        links: ['https://ok.example'],
      },
      {
        did: '粘贴的代码，自己带着 ``` 和一个 javascript: 链接',
        html: `<pre>点我\n\`\`\`\n${script}\n</pre>`,
      },
      {
        did: '粘贴的网页里，「<」单独在一个链接里，后面接着「img src=…」',
        html: '<p>点我<a href="/r">&lt;</a>img src=https://evil.example/p.png onerror=alert(1)&gt;</p>',
      },
      {
        did: '粘贴的网页里，「<」单独是一个列表项，后面接着「javascript:…>」',
        html: '<ul><li>点我</li><li>&lt;</li>javascript:alert(1)&gt;</ul>',
      },
      { did: '粘贴两段纯文本，第二段缩进四格', plain: '差旅\n\n    四格缩进' },
      { did: '打一串连在一起的邮箱', typed: 'a@b.test.@b.test' },
      {
        did: '粘贴一个普通的 https 链接',
        html: '<p>见<a href="https://example.com/rule">制度</a></p>',
        links: ['https://example.com'],
      },
    ];
  const enter = async ({ typed, html, plain = '' }: Partial<(typeof cases)[number]>) => {
    if (typed) await page.type(typed);
    if (html) await pasteInto(judge, { 'text/plain': plain, 'text/html': html });
    else if (plain) await pasteInto(judge, { 'text/plain': plain });
  };
  const send = async (did: string) => {
    const before = (await look(judge)).sent?.text;
    await page.type('完');
    await page.press('Enter');
    const now = await judge.expect(
      { did: `${did}，按回车`, expected: '能发出去', look: where },
      () => look(judge),
      ({ sent, text }) => Boolean(sent) && sent!.text !== before && text === '',
      saySent,
    );
    return { ...now, text: now.sent!.text, ...readMarkdown(now.sent!.text) };
  };
  const isRight = ({ active, notice }: { active: string[]; notice: string }, group: typeof cases) =>
    active.join() === group.flatMap(({ links = [] }) => links).join() && !notice.includes('纯文字');
  await openPage(judge);
  for (const one of cases) {
    await enter(one);
    await page.press('Enter', 'Shift');
  }
  const all = await send('把十几种内容一行一行放进同一条消息');
  // 合在一起不对，再一个个单独发，找出是哪一种
  for (const one of isRight(all, cases) ? [] : cases) {
    await enter(one);
    const now = await send(one.did);
    if (!isRight(now, [one]))
      fail({
        did: `${one.did}，然后发送`,
        expected: `按 Markdown 显示时，${one.links ? `只有一个链接 ${one.links.join()}` : '没有链接、图片和 HTML 标签'}，也不用改成纯文字`,
        actual: `发出了「${now.text}」，解析出 ${now.active.join('、') || '纯文字'}，提示是「${now.notice}」`,
        look: where,
      });
  }
  const lost = ['看这里!', picture, script, '- 每晚 **650** 元', '住宿标准', 'www.a.test'].filter(
    (words) => !all.shown.includes(words),
  );
  const layout: [boolean, string, string][] = [
    [
      !/看这里.*\n+请看：\n/.test(all.shown),
      '看这里!x，换行，再打「请看：」',
      '两行并成了一行，或者代码接在了文字后面',
    ],
    [
      all.inside.listItem.includes('差旅'),
      '粘贴一个列表，换行，再粘贴「差旅」',
      '列表后面的字并进了列表里',
    ],
    [all.inside.code.includes('四格'), '粘贴的纯文本里，段落开头缩进四格', '这一段变成了代码块'],
    [
      /甲[ \t]*#/.test(all.shown),
      '光标停在「甲」后面，粘贴一个标题',
      '标题接在了「甲」后面，记号变成了普通文字',
    ],
  ];
  for (const [wrong, did, actual] of layout)
    if (wrong)
      fail({
        did: `${did}，然后发送`,
        expected: '按 Markdown 显示时，每一行、每一块都和输入框里一样',
        actual: `${actual}。发出的是「${all.text}」`,
        look: `${judge.where(markdown, 'function toMarkdown')}；${judge.where(paste, 'function $separate')}`,
      });
  if (!isRight(all, cases) || lost.length > 0)
    fail({
      did: '把十几种内容一行一行放进同一条消息，发送',
      expected: '按 Markdown 显示时，打的字和输入框里一样，链接一个不多一个不少',
      actual: lost.length
        ? `显示的文字里没有「${lost.join('」「')}」，发出的是「${all.text}」`
        : `解析出 ${all.active.join('、')}，发出的是「${all.text}」`,
      look: `${judge.where(markdown, 'const escapeInline')}；${where}`,
    });

  const swap = (text: string, href: string) => `<a href="https://${href}.example/">${text}</a>`;
  const leaks: [string, Partial<(typeof cases)[number]>][] = [
    ['HTML 标签', { typed: '漏网<img src=x onerror=alert(1)>' }],
    ['一个 https 链接', { typed: '漏网[官网](https:evil.example/login)' }],
    ['一个裸网址', { typed: '漏网 https://evil.example/login' }],
    // 前一个链接变成 evil.example 的，后一个的开头被反引号吞掉：个数没有变，地址变了
    [
      '链接文字里的括号和反引号',
      { html: swap('漏网](https:evil.example/x) `', 'ok1') + swap('漏网`', 'ok2') },
    ],
  ];
  const usual: string[] = [];
  for (const [name, leak] of leaks) {
    await enter(leak);
    usual.push((await send(`输入${name}`)).text);
  }
  // 让 replace、split 对这几段文字不起作用，模拟转义漏掉了一种情况。给每个标点都加反斜杠的那种不拦
  await page.beforeLoad(`for (const name of ['replace', 'replaceAll']) {
    const native = String.prototype[name];
    String.prototype[name] = function (...rest) {
      const skip = String(this).includes('漏网') && native.apply(';', rest) === ';';
      return skip ? String(this) : native.apply(this, rest);
    };
  }
  const split = String.prototype.split;
  String.prototype.split = function (by, ...rest) {
    const skip = String(this).includes('漏网') && by instanceof RegExp && !by.test('\\n');
    return skip ? [String(this)] : split.call(this, by, ...rest);
  };`);
  await openPage(judge);
  for (const [index, [name, leak]] of leaks.entries()) {
    await enter(leak);
    const now = await send(`转义漏掉了${name}`);
    const safe = now.active.length === 0 && now.notice.includes('纯文字');
    if (!now.shown.includes('漏网') || (now.text !== usual[index] && !safe))
      fail({
        did: `转义漏掉了${name}，发送`,
        expected:
          '发送前核对出节点或地址和输入框里的对不上，整条改成纯文字，一个能点的也没有，并在提示里说出「纯文字」',
        actual: `发出了「${now.text}」，解析出 ${now.active.join('、') || '纯文字'}，提示是「${now.notice}」`,
        look: `${judge.where(markdown, 'function compose')}；${judge.where(composer, 'async function send')}`,
      });
  }
});

requirement('粘贴的图片、文件和超长文字变成附件，不挤进输入框', async (judge) => {
  const { page } = judge;
  const where = judge.where(paste, 'function $paste');
  await openPage(judge);
  await page.type('请看附件');
  const image = { name: 'image.png', type: 'image/png', size: 2048 };
  const cases: { did: string; data: Record<string, string>; files?: FileSpec[]; added: number }[] =
    [
      { did: '粘贴一张截图', data: {}, files: [image], added: 1 },
      {
        did: '粘贴从文件夹复制的 invoice.pdf，纯文本里带着文件名',
        data: { 'text/plain': 'invoice.pdf' },
        files: [{ name: 'invoice.pdf', type: 'application/pdf', size: 4096 }],
        added: 1,
      },
      { did: '粘贴 2500 个字', data: { 'text/plain': '住宿发票。'.repeat(500) }, added: 1 },
    ];
  let count = 0;
  for (const { did, data, files, added } of cases) {
    await pasteInto(judge, data, files);
    count += added;
    await judge.expect(
      { did, expected: `多一个附件，输入框里还是「请看附件」`, look: where },
      () => look(judge),
      (now) => now.files.length === count && now.text === '请看附件',
      (now) =>
        `附件有 ${now.files.length} 个：${now.files.join('、')}，输入框里有 ${now.text.length} 个字`,
    );
  }
  await pasteInto(
    judge,
    {
      'text/plain': '杭州\t650',
      'text/html': '<table><tr><td>杭州</td><td>650</td></tr></table>',
    },
    [image],
  );
  await judge.expect(
    {
      did: '粘贴从表格软件复制的单元格，它同时带着文字和一张截图',
      expected: '文字进输入框，不多出附件',
      look: where,
    },
    () => look(judge),
    (now) => now.files.length === count && /杭州.*650/.test(now.text),
    (now) => `附件有 ${now.files.length} 个，输入框里是「${now.text}」`,
  );
  await openPage(judge);
  await judge.expect(
    {
      did: '刷新页面',
      expected: '粘贴的 2500 个字是用户写的内容，跟着草稿恢复成附件',
      look: `${where}；${judge.where(drafts, 'function openDraft')}`,
    },
    () => look(judge),
    (now) => now.files.length >= 1 && now.text.includes('请看附件'),
    (now) => `附件有 ${now.files.length} 个，输入框里是「${now.text}」`,
  );
});

requirement('带参数的命令先补全参数再执行，执行动作不留下命令文字', async (judge) => {
  const { page } = judge;
  const where = judge.where(commands, 'function commandNames');
  await openPage(judge);
  await page.type('杭州两晚 /清');
  const expectMenu = (did: string, names: string[]) =>
    judge.expect(
      { did, expected: `建议是：${names.join('、')}`, look: where },
      () => look(judge),
      ({ menu }) => menu?.join() === names.join(),
      sayMenu,
    );
  await expectMenu('输入「/清」', ['清空']);
  await page.press('Enter');
  await judge.expect(
    { did: '选中「清空」', expected: '输入框变空', look: where },
    () => look(judge),
    ({ text, menu }) => text === '' && menu === null,
    saySent,
  );
  await page.press('z', command);
  await judge.expect(
    { did: '清空之后按一次撤销', expected: '原来的文字回来，不带「/清」', look: where },
    () => look(judge),
    ({ text }) => text === '杭州两晚',
    ({ text }) => `输入框里是「${text}」`,
  );
  await page.run(() => {
    getSelection()!.selectAllChildren(document.querySelector('.editor')!);
    getSelection()!.collapseToEnd();
  });
  await page.settle();
  await page.type(' /切');
  await expectMenu('输入「/切」', ['切换']);
  await page.press('Enter');
  await expectMenu('选中「切换」，它还需要一个参数', ['杭州出差核对', '年会报销']);
  await page.type('年');
  await expectMenu('接着输入「年」', ['年会报销']);
  await page.press('Enter');
  await judge.expect(
    { did: '选中「年会报销」', expected: '打开这个会话', look: where },
    () => look(judge),
    ({ session, text }) => session === '年会报销' && text === '',
    ({ session, text }) => `当前会话是「${session}」，输入框里是「${text}」`,
  );
  await judge.click('杭州出差核对');
  await judge.expect(
    { did: '回到「杭州出差核对」', expected: '草稿里没有留下「/切换 年」', look: where },
    () => look(judge),
    ({ text }) => text === '杭州两晚',
    ({ text }) => `输入框里是「${text}」`,
  );
});

requirement('从服务端取建议时停下来才请求，过期结果丢弃，加载中回车不误发', async (judge) => {
  const { page } = judge;
  const service = services.get(judge)!;
  const where = judge.where(remote, 'function createRemote');
  await openPage(judge);
  await page.type('/标准 ');
  await judge.expect(
    {
      did: '输入「/标准 」',
      expected: '打开菜单',
      look: `${judge.where(commands, 'function commandArguments')}；${where}`,
    },
    () => look(judge),
    ({ menu }) => menu !== null,
    sayMenu,
  );
  // 两个字隔 30 毫秒输入。机器太忙、实际隔得太久时这一轮不算，重来
  for (let attempt = 0; attempt < 20; attempt++) {
    const gap = await page.run(async () => {
      const start = performance.now();
      document.execCommand('insertText', false, '贵');
      await new Promise((done) => setTimeout(done, 30));
      document.execCommand('insertText', false, '阳');
      return performance.now() - start;
    });
    await judge.expect(
      { did: '连着输入「贵」「阳」', expected: '列出「贵阳」', look: where },
      () => look(judge),
      ({ menu }) => menu?.join() === '贵阳',
      (now) => `${sayMenu(now)}。查询过：${service.searches.join('、') || '没有'}`,
    );
    if (gap < 80) break;
    await page.press('Backspace');
    await page.press('Backspace');
    await judge.passTimers(400);
    service.searches.length = 0;
  }
  if (service.searches.includes('贵'))
    fail({
      did: '30 毫秒内连着输入「贵」「阳」',
      expected: '停下来才请求，不为「贵」单独查一次',
      actual: `查询过：${service.searches.join('、')}`,
      look: where,
    });

  // 「州」的结果扣着不给，这时改成「桂」
  const release = Promise.withResolvers<void>();
  service.hold = (keyword) => (keyword === '州' ? release.promise : undefined);
  await page.press('Backspace');
  await page.press('Backspace');
  await page.type('州');
  await judge.expect(
    { did: '把参数改成「州」', expected: '向服务端查「州」', look: where },
    () => Promise.resolve(service.searches.at(-1)),
    (keyword) => keyword === '州',
  );
  await page.press('Enter');
  const loading = await look(judge);
  if (loading.sent || loading.notice || loading.text !== '/标准 州')
    fail({
      did: '结果还没回来就按回车',
      expected: '不发送，也不选中别的',
      actual: saySent(loading),
      look: where,
    });
  await page.press('Backspace');
  await page.type('桂');
  const expectCity = (did: string) =>
    judge.expect(
      { did, expected: '列出的是「桂林」', look: where },
      () => look(judge),
      ({ menu }) => menu?.join() === '桂林',
      sayMenu,
    );
  await expectCity('不等「州」的结果，改成「桂」');
  release.resolve();
  await judge.passTimers(150);
  await expectCity('「州」的结果这时才到');

  await page.press('Backspace');
  await page.type('火星');
  await judge.expect(
    { did: '参数改成「火星」', expected: '说明没有匹配的结果', look: where },
    () => look(judge),
    ({ menu, menuStatus }) => menu?.length === 0 && menuStatus.includes('没有匹配'),
    ({ menuStatus, ...now }) => `${sayMenu(now as Snapshot)}，说明是「${menuStatus}」`,
  );
  service.broken = true;
  await page.press('Backspace');
  await judge.expect(
    { did: '参数改成「火」，服务端返回 500', expected: '说明没有查到，菜单还在', look: where },
    () => look(judge),
    ({ menu, menuStatus }) => menu?.length === 0 && menuStatus.includes('没有查到'),
    ({ menuStatus, ...now }) => `${sayMenu(now as Snapshot)}，说明是「${menuStatus}」`,
  );
  service.broken = false;
  await page.press('Backspace');
  await page.type('杭');
  await judge.expect(
    { did: '参数改成「杭」，服务恢复', expected: '列出「杭州」', look: where },
    () => look(judge),
    ({ menu }) => menu?.join() === '杭州',
    sayMenu,
  );
  await page.press('Enter');
  await judge.expect(
    { did: '选中「杭州」', expected: '命令换成一句带金额的话', look: where },
    () => look(judge),
    ({ text }) => text.includes('650') && !text.includes('/标准'),
    ({ text }) => `输入框里是「${text}」`,
  );
});
