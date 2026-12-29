import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import { Lesson, PageBuildError } from '../../5-8-react-flow-basics/dev/flow-page.ts';
import { DRAFT_KEY, Editor, link, step, where, type File } from './editor-page.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

/** 保存和草稿的几个函数写在哪 */
const at = (...places: string[]) => where(target, ...places);

let lesson: Lesson;
let broken: PageBuildError | undefined;
beforeAll(async () => {
  try {
    lesson = await Lesson.open(target);
  } catch (error) {
    // 代码打包不了：每条要求都用这份说明报告
    if (!(error instanceof PageBuildError)) throw error;
    broken = error;
  }
}, 90_000);
afterAll(() => lesson?.close());

/** 每条要求打开一个新页面，互不影响，所以几条可以同时判 */
function requirement(name: string, run: (editor: Editor) => Promise<void>, file?: File) {
  test.concurrent(name, { timeout: 60_000 }, async () => {
    if (broken) throw broken;
    const editor = await Editor.open(lesson, file);
    try {
      await run(editor);
    } finally {
      await editor.flow.close();
    }
  });
}

const list = (items: readonly string[]) => items.join('、') || '没有';
const STATUS = '[role="status"]';

/** 等画布上的节点都在期望的位置 */
function expectPositions(editor: Editor, action: string, expected: string[], hint: string) {
  return editor.flow.expect(action, () => editor.flow.positions(), expected, {
    said: list,
    hint,
  });
}

/** 画布上有几个步骤、几条连线 */
function expectCounts(editor: Editor, action: string, expected: [number, number], hint: string) {
  const { flow } = editor;
  return flow.expect(
    action,
    async () => [(await flow.nodes()).length, await flow.drawnEdges()],
    expected,
    { said: ([nodes, edges]) => `画布上有 ${nodes} 个步骤、${edges} 条连线`, hint },
  );
}

function expectDisabled(
  editor: Editor,
  action: string,
  button: '撤销' | '重做',
  expected: boolean,
  hint: string,
) {
  return editor.flow.expect(action, () => editor.flow.buttonDisabled(button), expected, {
    said: (value) =>
      value === null ? `没有「${button}」按钮` : `「${button}」${value ? '不能点' : '可以点'}`,
    hint,
  });
}

function expectValue(
  editor: Editor,
  action: string,
  id: string,
  expected: string,
  hint: string,
  index = 0,
) {
  return editor.flow.expect(action, async () => (await editor.values(id))[index] ?? '', expected, {
    said: (value) => `${id} 的输入框里是「${value}」`,
    hint,
  });
}

// ---- 历史 ----

requirement('拖动一次只占一步撤销，拖动途中按撤销不管用', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('record', 'change');
  const start = await flow.positions();
  await editor.drag('region', 70, 30);
  const first = await flow.positions();
  if (first.join() === start.join())
    flow.fail('把「核对地区」往右下拖。', '步骤跟着移动', '步骤没有动', lesson.where('change'));

  const held = await editor.drag('region', 60, 20, { hold: true });
  const dragging = await flow.positions();
  if (dragging.join() === first.join())
    flow.fail('再拖一次「核对地区」，还没有松手。', '步骤跟着指针移动', '松手之前步骤没有动', hint);
  await editor.clickByCode('撤销');
  await expectPositions(editor, '按着鼠标时执行撤销。', dragging, lesson.where('undo'));
  await flow.page.up(held);
  await flow.page.settle();

  await flow.clickButton('撤销');
  await expectPositions(editor, '松手以后点一次「撤销」。', first, hint);
  await flow.clickButton('撤销');
  await expectPositions(editor, '拖了两次，点第二次「撤销」。', start, hint);
  await expectDisabled(editor, '两次拖动都撤销完。', '撤销', true, hint);
  await flow.clickButton('重做');
  await expectPositions(editor, '点一次「重做」。', first, lesson.where('redo'));
});

requirement('拖出去又拖回原处不占一步，也不作废重做', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('record', 'sameContent');
  const start = await flow.positions();
  await editor.drag('policy', 60, 40);
  const moved = await flow.positions();
  await flow.clickButton('撤销');
  await expectPositions(editor, '拖动「读取制度」，再点「撤销」。', start, hint);

  const from = await editor.title('region');
  await flow.page.move(from);
  await flow.page.down(from);
  for (const x of [2, 40, 90, 40, 0]) await flow.page.move({ x: from.x + x, y: from.y });
  await flow.page.up(from);
  await flow.page.settle();
  const action = '把「核对地区」拖出去，不松手又拖回原处，再松手。';
  await expectDisabled(editor, action, '撤销', true, hint);
  await expectDisabled(editor, action, '重做', false, hint);
  await flow.clickButton('重做');
  await expectPositions(editor, `${action}然后点「重做」。`, moved, hint);
});

requirement('连续按方向键、连续打字各合成一步，停一会儿再来是新的一步', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('record', 'onNodesChange');
  const start = await flow.positions();
  await editor.select('region');
  await expectDisabled(editor, '点一下「核对地区」，选中它。', '撤销', true, hint);
  await editor.pressQuickly('ArrowRight', 5);
  const first = await flow.positions();
  if (first.join() === start.join())
    flow.fail('选中「核对地区」，按 5 次右方向键。', '步骤往右移', '步骤没有动', hint);
  await editor.pause();
  await editor.pressQuickly('ArrowRight', 3);
  await editor.clickByCode('撤销');
  const keys = '选中「核对地区」，按 5 次右方向键，停几秒，再按 3 次。';
  await expectPositions(editor, `${keys}点一次「撤销」。`, first, hint);
  await editor.clickByCode('撤销');
  await expectPositions(editor, `${keys}点第二次「撤销」。`, start, hint);

  await editor.select('region');
  await flow.page.press('ArrowRight');
  const one = await flow.positions();
  await editor.select('amount');
  await flow.page.press('ArrowRight');
  await editor.clickByCode('撤销');
  const both = '用方向键挪一下「核对地区」，马上换成「核对金额」再挪一下，点一次「撤销」。';
  await expectPositions(editor, both, one, hint);
  await editor.clickByCode('撤销');

  const typingHint = lesson.where('setParams', 'record');
  await flow.page.click(await editor.input('region'));
  await editor.typeQuickly('甲乙丙');
  await flow.page.click(await editor.input('policy'));
  await editor.typeQuickly('ab');
  const [typed = ''] = await editor.values('region');
  const typing = '在「核对地区」里打 3 个字，马上又在「读取制度」里打 2 个字。';
  await editor.clickByCode('撤销');
  await expectValue(editor, `${typing}点一次「撤销」。`, 'policy', 'expense-policy', typingHint);
  await expectValue(editor, `${typing}点一次「撤销」。`, 'region', typed, typingHint);
  await editor.clickByCode('撤销');
  await expectValue(editor, `${typing}点第二次「撤销」。`, 'region', '全国', typingHint);

  await flow.page.click(await editor.input('branch', 0));
  await flow.page.type('x');
  await flow.page.click(await editor.input('branch', 1));
  await flow.page.type('丁');
  const [field = ''] = await editor.values('branch');
  await editor.clickByCode('撤销');
  const fields = '在「条件分支」的「按哪个字段分」里打 1 个字，马上又改第 1 个分支的名称。';
  await expectValue(editor, `${fields}点一次「撤销」。`, 'branch', '超出上限', typingHint, 1);
  await expectValue(editor, `${fields}点一次「撤销」。`, 'branch', field, typingHint);
  await editor.clickByCode('撤销');

  await flow.clickButton('添加分支');
  await flow.clickButton('添加分支');
  await editor.clickByCode('撤销');
  await flow.expect(
    '点两次「添加分支」，再点一次「撤销」。',
    async () => (await editor.values('branch')).length - 1,
    3,
    { said: (value) => `条件分支有 ${value} 个分支`, hint: typingHint },
  );
});

requirement('删除步骤连同连线只占一步，撤销后再编辑会作废重做', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('onBeforeDelete', 'change');
  await editor.select('policy');
  await flow.page.press('Backspace');
  await expectCounts(editor, '选中「读取制度」，按退格键。', [5, 5], hint);
  await flow.clickButton('撤销');
  await expectCounts(editor, '删除以后点一次「撤销」。', [6, 7], hint);
  await expectDisabled(editor, '删除以后点一次「撤销」。', '撤销', true, hint);
  await flow.clickButton('重做');
  await expectCounts(editor, '再点「重做」。', [5, 5], lesson.where('redo'));
  await flow.clickButton('撤销');
  const before = await flow.positions();
  await editor.drag('amount', 60, 40);
  const action = '撤销删除以后，拖动「核对金额」。';
  await expectDisabled(editor, action, '重做', true, lesson.where('record'));
  await flow.clickButton('撤销');
  await expectPositions(editor, `${action}再点「撤销」。`, before, lesson.where('record'));
});

// ---- 快捷键和剪贴板 ----

requirement('快捷键能撤销、重做、全选，焦点在输入框里时不管', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('useShortcuts');
  const start = await flow.positions();
  await editor.drag('region', 70, 30);
  const moved = await flow.positions();
  for (const [name, key, modifiers, expected] of [
    ['Ctrl+Z', 'z', ['Control'], start],
    ['Ctrl+Shift+Z', 'Z', ['Control', 'Shift'], moved],
    ['⌘Z', 'z', ['Meta'], start],
    ['⌘⇧Z', 'Z', ['Meta', 'Shift'], moved],
    ['第二次 Ctrl+Z', 'z', ['Control'], start],
    ['Ctrl+Y', 'y', ['Control'], moved],
  ] as const) {
    await flow.page.press(key, ...modifiers);
    await expectPositions(editor, `拖动一次以后，依次按到 ${name}。`, [...expected], hint);
  }
  await flow.page.press('a', 'Control');
  await flow.expect('按 Ctrl+A。', async () => (await flow.selected()).length, 6, {
    said: (value) => `选中了 ${value} 个步骤`,
    hint,
  });

  await editor.clickBlank();
  await editor.retype('region', '北京');
  await flow.page.press('a', 'Control');
  await flow.page.press('z', 'Control');
  await flow.page.press('z', 'Meta');
  const inside = '焦点在「核对地区」的输入框里，打两个字，按 Ctrl+A、Ctrl+Z 和 ⌘Z。';
  await expectPositions(editor, inside, moved, hint);
  const selected = await flow.selected();
  if (selected.length > 1) flow.fail(inside, '画布上的选中不变', `选中了 ${list(selected)}`, hint);
  if ((await editor.clip('copy')) !== null)
    flow.fail(
      '焦点在输入框里，按复制。',
      '交给浏览器复制文字',
      '页面拦下了 copy 事件，复制的是步骤',
      hint,
    );
  const count = (await flow.nodes()).length;
  const pasted = { version: 2, nodes: [step('extra', 'policy', 0, 900)], edges: [] };
  const taken = await editor.paste(JSON.stringify(pasted));
  if (taken || (await flow.nodes()).length !== count)
    flow.fail(
      '焦点在输入框里，粘贴一段流程的 JSON。',
      '交给浏览器粘贴文字，画布不变',
      '页面拦下了 paste 事件，粘贴的是步骤',
      hint,
    );

  await editor.clickBlank();
  await editor.select('policy');
  await editor.selectText('h1');
  if ((await editor.clip('copy')) !== null)
    flow.fail(
      '选中一个步骤，又用鼠标选中了页面标题里的文字，按复制。',
      '交给浏览器复制文字',
      '页面拦下了 copy 事件，复制的是步骤',
      hint,
    );
  await editor.unselectText();
});

const parse = (text: string | null): File | undefined => {
  try {
    return JSON.parse(text ?? '') as File;
  } catch {
    return undefined;
  }
};

requirement('复制粘贴换新编号，只带选中步骤之间的连线，不压住别的卡片', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('insertCopy');
  await editor.retype('amount', '700');
  await editor.select('amount');
  await editor.select('branch', { add: true });
  const text = await editor.clip('copy');
  const copied = parse(text);
  const picking = '选中「核对金额」和「条件分支」，按复制。';
  if (!text || !copied)
    return flow.fail(
      picking,
      '剪贴板里是选中部分的 JSON',
      text === null ? '页面没有接手 copy 事件' : `剪贴板里是 ${text.slice(0, 60) || '空的'}`,
      lesson.where('useShortcuts', 'copy'),
    );
  await flow.expect(
    picking,
    () => Promise.resolve([copied.nodes.length, copied.edges.length]),
    [2, 1],
    {
      said: ([nodes, edges]) => `剪贴板里有 ${nodes} 个步骤、${edges} 条连线`,
      hint: lesson.where('pickSelected'),
    },
  );

  const old = new Set((await flow.nodes()).map(({ id }) => id));
  await editor.paste(text);
  await expectCounts(editor, `${picking}再按粘贴。`, [8, 8], hint);
  const added = (await flow.nodes()).map(({ id }) => id).filter((id) => !old.has(id));
  await flow.expect(`${picking}再按粘贴。`, () => flow.selected(), added.toSorted(), {
    said: (value) => `选中的是 ${list(value)}`,
    hint,
  });
  // 新放进来的都选中着，再复制一次就能看到它们的内容
  const pasted = parse(await editor.clip('copy'));
  const [edge] = pasted?.edges ?? [];
  const amount = pasted?.nodes.find(({ kind }) => kind === 'amount');
  const branch = pasted?.nodes.find(({ kind }) => kind === 'branch');
  if (edge?.source !== amount?.id || edge?.target !== branch?.id || edge?.targetHandle !== 'value')
    flow.fail(
      `${picking}再按粘贴，看新连线的两端。`,
      '从新的「核对金额」接到新的「条件分支」',
      edge ? `从 ${edge.source} 接到 ${edge.target}` : '两个新步骤之间没有连线',
      hint,
    );
  if (amount?.params?.['limit'] !== 700)
    flow.fail(
      '把每晚上限改成 700，复制粘贴「核对金额」。',
      '新步骤的上限也是 700',
      `新步骤的参数是 ${JSON.stringify(amount?.params)}`,
      hint,
    );
  await editor.paste(text);
  await flow.clickButton('复制一份');
  await expectCounts(
    editor,
    '再粘贴一次，然后点「复制一份」。',
    [12, 10],
    lesson.where('duplicate', 'insertCopy'),
  );
  await flow.expect('一共放进去三份，看有没有卡片压在一起。', () => editor.overlaps(), [], {
    said: (value) => (value.length ? `${list(value)} 重叠` : '没有重叠'),
    hint,
  });
});

requirement('粘贴的内容先检查，不合规则的整份不收，剪切和粘贴各占一步', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('paste');
  const nodes = [step('a', 'region', 0, 900), step('b', 'amount', 300, 900)];
  const bad: [string, string, string][] = [
    ['一段普通文字', '请核对住宿费', 'JSON 语法有误'],
    [
      '有一条线从不存在的步骤出发的流程',
      JSON.stringify({
        version: 2,
        nodes,
        edges: [link('x', 'missing.citation → b.citation')],
      }),
      '第 1 条连线',
    ],
    [
      '两条线围成环的流程',
      JSON.stringify({
        version: 2,
        nodes,
        edges: [link('x', 'a.decision → b.previous'), link('y', 'b.decision → a.previous')],
      }),
      '第 2 条连线',
    ],
  ];
  for (const [name, text, reason] of bad) {
    await editor.paste(text);
    await expectCounts(editor, `粘贴${name}。`, [6, 7], hint);
    await flow.expect(
      `粘贴${name}。`,
      async () => (await editor.text(STATUS)).includes(reason),
      true,
      {
        said: (value) => (value ? `状态文字里有「${reason}」` : `状态文字里没有「${reason}」`),
        hint,
      },
    );
  }
  await expectDisabled(editor, '粘贴了三次都没有收下。', '撤销', true, hint);

  const other = { ...step('price', 'price-lookup', 0, 900), vendor: '试用接口' };
  await editor.paste(JSON.stringify({ version: 2, nodes: [...nodes, other], edges: [] }));
  await expectCounts(editor, '粘贴一份正常的流程，有 3 个步骤。', [9, 7], hint);
  const cut = parse(await editor.clip('cut'));
  await expectCounts(editor, '再按剪切。', [6, 7], lesson.where('useShortcuts', 'removeSelected'));
  const kept = cut?.nodes.find(({ kind }) => kind === 'price-lookup');
  if (kept?.vendor !== '试用接口' || kept.id === 'price')
    flow.fail(
      '粘贴的 3 个步骤里有一个不认识的种类，剪切后看剪贴板。',
      '换了新编号，其余内容和原来一样',
      kept ? `内容是 ${JSON.stringify(kept)}` : '剪贴板里没有它',
      lesson.where('insertCopy'),
    );
  await flow.clickButton('撤销');
  await expectCounts(editor, '点一次「撤销」。', [9, 7], hint);
  await flow.clickButton('撤销');
  await expectCounts(editor, '点第二次「撤销」。', [6, 7], hint);
});

// ---- 布局和能不能运行 ----

type Placed = { id: string; x: number; y: number; width: number; height: number };

/** 哪些连线的下游没有完全在上游右边 */
const backward = (boxes: Placed[], edges: File['edges']) =>
  edges.flatMap(({ source, target: goal }) => {
    const [from, to] = [source, goal].map((id) => boxes.find((box) => box.id === id));
    return from && to && to.x < from.x + from.width ? [`${source} → ${goal}`] : [];
  });

const manyCases = {
  field: 'result',
  cases: Array.from({ length: 5 }, (_, index) => ({ id: `c${index}`, label: `分支 ${index}` })),
};
/** 全部堆在一起。有几条捷径跨过好几列，extra 和五个出口的 sort 在同一列 */
const messy: File = {
  version: 2,
  nodes: [
    step('draft', 'draft', 50, 70),
    step('late', 'amount', 60, 80),
    { ...step('sort', 'branch', 70, 90), params: manyCases },
    step('middle', 'region', 80, 100),
    step('first', 'region', 90, 110),
    step('read', 'policy', 100, 120),
    step('alone', 'policy', 110, 130),
    step('notice', 'draft', 120, 140),
    step('extra', 'amount', 130, 150),
  ],
  edges: [
    link('e1', 'read.citation → first.citation'),
    link('e2', 'first.citation → middle.citation'),
    link('e3', 'middle.citation → late.citation'),
    link('e4', 'read.citation → draft.material'),
    link('e5', 'late.decision → sort.value'),
    link('e6', 'first.decision → late.previous'),
    link('e7', 'sort.case:c0 → draft.decision'),
    link('e8', 'sort.case:c4 → notice.decision'),
    link('e9', 'middle.citation → extra.citation'),
    link('e10', 'late.decision → extra.previous'),
  ],
};

requirement(
  '自动布局让连线从左到右，卡片都不重叠，只占一步',
  async (editor) => {
    const { flow } = editor;
    const hint = lesson.where('arrange', 'columnsOf');
    const start = await flow.positions();
    const corner = async () => {
      const boxes = await editor.boxes();
      return [Math.min(...boxes.map(({ x }) => x)), Math.min(...boxes.map(({ y }) => y))];
    };
    const topLeft = await corner();
    await flow.clickButton('自动布局');
    const action = '9 个步骤堆在一起，其中一个条件分支有 5 个出口，点「自动布局」。';
    await flow.expect(action, async () => backward(await editor.boxes(), messy.edges), [], {
      said: (value) => (value.length ? `${list(value)} 的下游不在上游右边` : '下游都在上游右边'),
      hint: lesson.where('columnsOf', 'arrange'),
    });
    await flow.expect(action, () => editor.overlaps(), [], {
      said: (value) => (value.length ? `${list(value)} 重叠` : '没有重叠'),
      hint,
    });
    await flow.expect(action, corner, topLeft, {
      said: ([x, y]) => `整张图的左上角在 (${x}, ${y})`,
      hint,
    });
    const arranged = await flow.positions();
    await flow.clickButton('自动布局');
    await expectPositions(editor, '再点一次「自动布局」。', arranged, hint);
    await flow.clickButton('撤销');
    await expectPositions(editor, '点了两次「自动布局」，点一次「撤销」。', start, hint);
  },
  messy,
);

requirement('选中几个步骤时只排它们，其余步骤和视口不动', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('arrange', 'layout');
  // 挪到这里以后，「条件分支」和下游叠着，也不在它左边
  await editor.drag('branch', 150, 0);
  await editor.clickBlank();
  await editor.select('normal');
  await editor.select('region', { add: true });
  await editor.select('branch', { add: true });
  const chosen = ['branch', 'region', 'normal'];
  const leftOf = (boxes: readonly { id: string; x: number }[]) =>
    Math.min(...boxes.filter(({ id }) => chosen.includes(id)).map(({ x }) => x));
  const before = (await editor.boxes()).filter(({ id }) => !chosen.includes(id));
  const left = leftOf(await flow.nodes());
  const viewport = await flow.viewport();
  await flow.clickButton('自动布局');
  const action =
    '把「条件分支」拖到右边的「起草通知」上，选中它们俩和「核对地区」，点「自动布局」。';
  await flow.expect(action, async () => leftOf(await flow.nodes()), left, {
    said: (value) => `选中的步骤里，最左边的一个在 x = ${value}`,
    hint,
  });
  const edges = [
    link('link-5', 'branch.case:c2 → normal.decision'),
    link('link-7', 'region.decision → normal.material'),
  ];
  await flow.expect(action, async () => backward(await editor.boxes(), edges), [], {
    said: (value) => (value.length ? `${list(value)} 的下游不在上游右边` : '下游都在上游右边'),
    hint,
  });
  await flow.expect(action, () => editor.overlaps(), [], {
    said: (value) => (value.length ? `${list(value)} 重叠` : '没有重叠'),
    hint: lesson.where('arrange', 'freeShift'),
  });
  const after = await editor.boxes();
  const moved = before.filter((old) => {
    const now = after.find(({ id }) => id === old.id);
    return now?.x !== old.x || now.y !== old.y;
  });
  if (moved.length > 0)
    flow.fail(action, '没选中的步骤不动', `${list(moved.map(({ id }) => id))} 也动了`, hint);
  const now = await flow.viewport();
  if (Math.abs(now.x - viewport.x) + Math.abs(now.y - viewport.y) > 1 || now.zoom !== viewport.zoom)
    flow.fail(action, '视口不动', '画布平移或缩放了', hint);
});

requirement('缺接线、缺参数的步骤在卡片上标出来，补齐后标记消失', async (editor) => {
  const { flow } = editor;
  const hint = lesson.where('CardProblems', 'problemsOf');
  const card = (id: string) =>
    flow.page.run(
      (node: string) =>
        document.querySelector(`.react-flow__node[data-id="${node}"] [aria-label="运行前要补上"]`)
          ?.textContent ?? '',
      id,
    );
  const expectMark = (action: string, id: string, words: string) =>
    flow.expect(
      action,
      async () => (words === '' ? (await card(id)) === '' : (await card(id)).includes(words)),
      true,
      {
        said: (value) =>
          words === ''
            ? `${id} 的卡片上${value ? '没有' : '还有'}标记`
            : `${id} 的卡片上${value ? '写着' : '没有写'}「${words}」`,
        hint,
      },
    );
  await expectMark('打开画完整的流程。', 'amount', '');

  await editor.select('policy');
  await flow.page.press('Backspace');
  await expectMark('删掉「读取制度」，看「核对金额」。', 'amount', '制度条款');
  await expectMark('删掉「读取制度」，看「核对地区」。', 'region', '制度条款');
  await flow.clickButton('撤销');
  await expectMark('再点「撤销」。', 'amount', '');

  await editor.retype('branch', '  ');
  await expectMark('把条件分支的「按哪个字段分」改成两个空格。', 'branch', '按哪个字段分');
  await editor.retype('branch', 'result');
  await expectMark('再填上 result。', 'branch', '');
  await flow.clickButton('去掉「超出上限」');
  await flow.clickButton('去掉「未超上限」');
  await expectMark('把条件分支的两个分支都去掉。', 'branch', '分支');

  await flow.clickButton('起草通知');
  const toolbar = await editor.text('.runnable');
  // 分支没了，两张起草通知断了线，新加的一张也没接线
  if (!toolbar.includes('4'))
    flow.fail(
      '去掉两个分支，再添加一个「起草通知」，看工具栏。',
      '写着还差 4 处：条件分支 1 处，三个「起草通知」各 1 处',
      `写着「${toolbar}」`,
      hint,
    );

  await editor.select('region');
  await flow.startCounting();
  await editor.drag('region', 40, -20);
  const report = await flow.stopCounting();
  const others = Object.entries(report.nodes).filter(([id]) => id !== 'region');
  if (others.length > 0)
    flow.fail(
      '有几张卡片带着标记时，拖动「核对地区」。',
      '只有它自己重新渲染',
      others.map(([id, times]) => `${id} 渲染了 ${times} 次`).join('，'),
      lesson.where('CardProblems', 'change'),
    );
});

// ---- 草稿和保存 ----

/** 等保存状态变成有改动或没有改动 */
function expectDirty(editor: Editor, action: string, dirty: boolean, hint: string) {
  return editor.flow.expect(
    action,
    async () => (await editor.saveState()).includes('没保存'),
    dirty,
    { said: (value) => (value ? '页面写着有没保存的改动' : '页面写着已保存'), hint },
  );
}

/** 等本机存储里出现或去掉草稿 */
async function waitForDraft(editor: Editor, wanted: (draft: string | null) => boolean) {
  await editor.flow.page.until(
    (key: string) => localStorage.getItem(key),
    [DRAFT_KEY],
    wanted,
    4000,
  );
  return editor.draft();
}

const withTitle = (title: string): File => ({
  version: 2,
  nodes: [
    step('read', 'policy', 0, 0),
    step('check', 'region', 300, 0),
    { ...step('tell', 'draft', 600, 0), params: { title } },
  ],
  edges: [
    link('e1', 'read.citation → check.citation'),
    link('e2', 'check.decision → tell.decision'),
  ],
});

requirement('没保存的改动写进草稿，重新打开能接着改，打不开的草稿不会被盖掉', async (editor) => {
  const { flow } = editor;
  const hint = at('autosave.ts startAutosave', 'saving.ts syncDraft');
  await expectDirty(editor, '刚打开流程。', false, at('saving.ts open'));
  if (await editor.leaving())
    flow.fail(
      '刚打开流程，什么都没改，要关掉页面。',
      '页面直接关掉，不该拦',
      '浏览器会先问一句「离开此网站？」',
      at('autosave.ts startAutosave'),
    );
  await editor.retype('region', '华东');
  await expectDirty(editor, '把适用地区改成「华东」。', true, at('history.ts sameContent'));
  const draft = await waitForDraft(editor, (text) => text?.includes('华东') ?? false);
  if (!draft?.includes('华东'))
    flow.fail(
      '把适用地区改成「华东」，停下来等一会儿。',
      `localStorage 的 ${DRAFT_KEY} 里有这次改动`,
      draft === null ? '没有这个键' : '草稿里没有「华东」',
      hint,
    );
  if (await editor.leaving())
    flow.fail(
      '草稿已经写好了，要关掉页面。',
      '页面直接关掉，不该拦：再打开内容还在',
      '浏览器会先问一句「离开此网站？」',
      hint,
    );
  // 改完马上离开，等不到计时器
  await editor.retype('region', '华南');
  await editor.reload();
  await expectValue(editor, '再改成「华南」，马上重新加载页面。', 'region', '华南', hint);
  await expectDirty(editor, '重新加载页面，接着上次的草稿。', true, at('saving.ts open'));

  // 计时器都扣着，草稿只能是切走的时候写的
  await editor.holdTimers('all');
  await editor.retype('region', '华中');
  await editor.hide();
  if (!(await editor.draft())?.includes('华中'))
    flow.fail(
      '接着草稿改成「华中」，马上切到别的标签页。',
      '切走的时候草稿就写好了',
      '草稿里没有「华中」',
      at('autosave.ts startAutosave'),
    );
  await editor.releaseTimers();

  // 新版页面写的草稿，这个版本读不懂
  const newer = JSON.stringify({ base: 1, text: JSON.stringify({ version: 9, 备注: '不能丢' }) });
  await flow.page.settle();
  await editor.removeDraft();
  await editor.select('policy');
  await editor.select('region');
  await editor.pause();
  if ((await editor.draft()) !== null)
    flow.fail(
      '草稿写好以后不再编辑，只是换着选中步骤。',
      '不再写草稿：内容没有变',
      '又写了一次草稿',
      hint,
    );
  await editor.writeDraft(newer);
  await flow.page.run(() => {
    // 不让这一页在离开时再写一次草稿
    Storage.prototype.setItem = () => {};
  });
  await editor.reload();
  const reopened = '草稿是更新的版本写的，这里读不懂。重新打开。';
  await expectValue(editor, reopened, 'region', '全国', at('saving.ts open', 'draft.ts readDraft'));
  await flow.expect(
    `${reopened}看状态文字。`,
    async () => /草稿|打不开|读不懂/.test(await editor.text(STATUS)),
    true,
    {
      said: (value) => (value ? '说了草稿打不开' : '没有提到草稿'),
      hint: at('saving.ts open'),
    },
  );
  await editor.retype('region', '西南');
  await waitForDraft(editor, (text) => text?.includes('西南') ?? false);
  const kept = (await editor.everythingStored()).some((text) => text.includes('不能丢'));
  if (!kept)
    flow.fail(
      `${reopened}接着编辑，等新的草稿写进去。`,
      '读不懂的草稿还留在本机存储里',
      '它被新草稿盖掉了',
      at('draft.ts readDraft'),
    );
});

requirement(
  '保存带上版本号，别人先保存过就提示冲突，由人选择用谁的',
  async (editor) => {
    const { flow } = editor;
    const hint = at('saving.ts save', 'saving.ts send');
    const conflict = async () => (await editor.text('[role="alert"]')) !== '';
    const expectConflict = (action: string, expected: boolean) =>
      flow.expect(action, conflict, expected, {
        said: (value) => (value ? '页面提示了冲突' : '页面没有提示冲突'),
        hint,
      });
    const titleOnServer = async () =>
      String(
        (await editor.server())?.file.nodes.find(({ id }) => id === 'tell')?.params?.['title'],
      );
    const expectServer = (action: string, title: string, revision: number) =>
      flow.expect(
        action,
        async () => [await titleOnServer(), (await editor.server())?.revision],
        [title, revision],
        { said: ([name, number]) => `服务端是第 ${number} 版，标题是「${name}」`, hint },
      );

    await editor.retype('tell', '我的第一稿');
    await flow.clickButton('保存');
    await expectDirty(editor, '改了标题，点「保存」。', false, hint);
    await expectServer('改了标题，点「保存」。', '我的第一稿', 2);
    if ((await waitForDraft(editor, (text) => text === null)) !== null)
      flow.fail('保存成功以后。', '草稿删掉了', '草稿还在', at('saving.ts syncDraft'));

    await editor.saveAsOther(3, withTitle('同事的'));
    await editor.retype('tell', '我的第二稿');
    await flow.clickButton('保存');
    const late = '同事先保存了第 3 版，再保存自己的「我的第二稿」。';
    await expectConflict(late, true);
    await expectServer(late, '同事的', 3);
    await expectValue(editor, late, 'tell', '我的第二稿', hint);

    const theirsHint = at('saving.ts takeTheirs');
    await waitForDraft(editor, (text) => text?.includes('我的第二稿') ?? false);
    await editor.holdTimers('all');
    await flow.clickButton('换成对方的');
    await expectValue(editor, `${late}点「换成对方的」。`, 'tell', '同事的', theirsHint);
    await flow.expect(`${late}点「换成对方的」。`, () => editor.draft(), null, {
      said: (value) => (value === null ? '草稿马上删掉了' : '自己的草稿还在，等着自动保存去删'),
      hint: theirsHint,
    });
    await editor.releaseTimers();
    await expectDirty(editor, `${late}点「换成对方的」。`, false, theirsHint);
    await expectConflict(`${late}点「换成对方的」。`, false);
    await flow.clickButton('撤销');
    await expectValue(editor, '换成对方的以后，点「撤销」。', 'tell', '我的第二稿', theirsHint);

    await editor.saveAsOther(4, withTitle('同事又改了'));
    await flow.clickButton('保存');
    await expectConflict('同事又保存了第 4 版，再点「保存」。', true);
    // 提示的是第 4 版，人答应盖掉的也只是第 4 版
    await editor.saveAsOther(5, withTitle('第三个人的'));
    await flow.clickButton('用我的覆盖');
    const third = '页面提示了第 4 版，这时第三个人又保存了第 5 版。点「用我的覆盖」。';
    const mineHint = at('saving.ts keepMine', 'saving.ts send');
    await flow.expect(
      third,
      async () => (await editor.text('[role="alert"]')).includes('第 5 版'),
      true,
      {
        said: (value) => (value ? '页面提示现在是第 5 版' : '没有提示第 5 版'),
        hint: mineHint,
      },
    );
    await expectServer(third, '第三个人的', 5);
    await flow.clickButton('用我的覆盖');
    const mine = '看到第 5 版的提示以后，再点「用我的覆盖」。';
    await expectServer(mine, '我的第二稿', 6);
    await expectConflict(mine, false);

    // 草稿里记着它是从第几版改来的
    await editor.retype('tell', '第三稿');
    await waitForDraft(editor, (text) => text?.includes('第三稿') ?? false);
    await editor.reload();
    const same = '有没保存的草稿，服务端没有新的版本。重新打开。';
    await expectValue(editor, same, 'tell', '第三稿', at('saving.ts open'));
    await expectConflict(same, false);
    await editor.saveAsOther(7, withTitle('第七版'));
    await editor.reload();
    await expectValue(
      editor,
      '有没保存的草稿时，同事保存了第 7 版。重新打开。',
      'tell',
      '第三稿',
      at('saving.ts open'),
    );
    await expectConflict('有没保存的草稿时，同事保存了第 7 版。重新打开。', true);
  },
  withTitle('开头'),
);

requirement(
  '等保存结果时的新改动仍算没保存，草稿写不下来时离开会提醒',
  async (editor) => {
    const { flow } = editor;
    const hint = at('saving.ts send', 'saving.ts save');
    await editor.holdTimers('saves');
    const opened = await editor.text(STATUS);
    await flow.clickButton('保存');
    await flow.expect(
      '刚打开流程，什么都没改，点「保存」。',
      async () => [await editor.heldTimers(), (await editor.text(STATUS)) !== opened],
      [0, true],
      {
        said: ([sent, told]) =>
          `发了 ${sent} 个保存请求，状态文字${told ? '说了一声' : `还是「${opened}」`}`,
        hint,
      },
    );
    await editor.retype('tell', '发出去的');
    await flow.page.press('s', 'Meta');
    await flow.expect(
      '改了「起草通知」的标题，焦点还在输入框里，按 ⌘S。',
      () => editor.heldTimers(),
      1,
      { said: (sent) => `发了 ${sent} 个保存请求`, hint: at('useShortcuts.ts actionFor') },
    );
    await editor.retype('tell', '等的时候又改的');
    await flow.clickButton('正在保存');
    const requests = await editor.heldTimers();
    if (requests !== 1)
      flow.fail(
        '点「保存」，服务端还没有回应时再点一次。',
        '只发一个保存请求',
        `发了 ${requests} 个`,
        hint,
      );
    await editor.releaseTimers();
    const action = '点「保存」，服务端还没有回应时又改了标题，然后保存成功。';
    await flow.expect(action, async () => (await editor.server())?.revision, 2, {
      said: (value) => `服务端是第 ${value ?? 1} 版`,
      hint,
    });
    await expectDirty(editor, action, true, hint);
    await expectValue(editor, action, 'tell', '等的时候又改的', hint);
    await flow.clickButton('保存');
    await expectDirty(editor, `${action}再点一次「保存」。`, false, hint);

    // 同一个浏览器的另一个标签页也有没保存的改动，草稿的键已经被它用了
    const other = JSON.stringify({ base: 3, text: JSON.stringify(withTitle('另一个标签页')) });
    const twoTabs = '另一个标签页写了草稿，还没保存。在这个标签页也改了标题，';
    const expectOther = (doing: string) =>
      flow.expect(`${twoTabs}${doing}`, async () => (await editor.draft()) === other, true, {
        said: (value) => (value ? '另一个标签页的草稿还在' : '另一个标签页的草稿没了'),
        hint: at('draft.ts writeDraft', 'draft.ts clearDraft'),
      });
    await editor.writeDraft(other);
    await editor.retype('tell', '这个标签页');
    await editor.pause();
    await expectOther('停下来等一会儿。');
    await flow.expect(`${twoTabs}要关掉页面。`, () => editor.leaving(), true, {
      said: (value) => (value ? '浏览器会先问一句' : '页面直接关掉，这边的改动没了'),
      hint: at('autosave.ts startAutosave', 'saving.ts syncDraft'),
    });
    await editor.removeDraft();
    const asked = await editor.leaving();
    if (!asked && !(await editor.draft())?.includes('这个标签页'))
      flow.fail(
        `${twoTabs}那边保存以后删掉了它的草稿，再关掉这个页面。`,
        '这边的改动写进了草稿，或者浏览器先问一句',
        '页面直接关掉，这边的改动没了',
        at('autosave.ts startAutosave', 'saving.ts syncDraft'),
      );
    await editor.writeDraft(other);
    await flow.clickButton('保存');
    await expectDirty(editor, `${twoTabs}点「保存」。`, false, hint);
    await expectOther('点「保存」。');
    await editor.removeDraft();

    await editor.fillStorage();
    await editor.retype('tell', '存不下来的');
    await editor.pause();
    await flow.expect(
      '浏览器的存储空间满了，草稿写不进去。改了标题，要关掉页面。',
      () => editor.leaving(),
      true,
      {
        said: (value) => (value ? '浏览器会先问一句' : '页面直接关掉，改动没了'),
        hint: at('autosave.ts startAutosave'),
      },
    );
    await flow.clickButton('保存');
    await flow.expect(
      '点「保存」，请求失败了。',
      async () => [
        await editor.text('.toolbar .primary'),
        /没有?保存|失败|出错|再试/.test(await editor.text(STATUS)),
      ],
      ['保存', true],
      {
        said: ([button, told]) =>
          `按钮上写着「${button}」，状态文字${told ? '说了' : '没有说'}没有保存成功`,
        hint,
      },
    );
    await expectDirty(editor, '点「保存」，请求失败了。', true, hint);
    const [exception] = flow.exceptions();
    if (exception)
      flow.fail('浏览器的存储空间满了。', '编辑照常进行', `页面抛出了异常：${exception}`, hint);
  },
  withTitle('开头'),
);
