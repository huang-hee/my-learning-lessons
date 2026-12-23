import { join } from 'node:path';
import { afterAll, beforeAll, test } from 'vitest';
import { FlowPage, Lesson, PageBuildError } from '../dev/flow-page.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');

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
function requirement(name: string, run: (flow: FlowPage) => Promise<void>) {
  test.concurrent(name, { timeout: 60_000 }, async () => {
    if (broken) throw broken;
    const flow = await lesson.page();
    try {
      await run(flow);
    } finally {
      await flow.close();
    }
  });
}

/** 侧栏里一项的值 */
function readout(flow: FlowPage, name: string): Promise<string | null> {
  return flow.page.run(
    (label: string) =>
      [...document.querySelectorAll('aside dt')]
        .find((term) => term.textContent.trim() === label)
        ?.nextElementSibling?.textContent?.trim() ?? null,
    name,
  );
}

function links(flow: FlowPage): Promise<string[]> {
  return flow.page.run(() =>
    [...document.querySelectorAll('aside [aria-label="连线清单"] li')]
      .map((item) => item.textContent.trim())
      .toSorted(),
  );
}

const list = (items: string[]) => items.join('、') || '没有';

async function expectLinks(flow: FlowPage, action: string, expected: string[], hint: string) {
  await flow.expect(action, () => links(flow), expected.toSorted(), {
    said: (value) => `连线清单是：${list(value)}`,
    hint,
  });
  await flow.expect(action, () => flow.drawnEdges(), expected.length, {
    said: (value) => `画布上画着 ${value} 条连线`,
    hint,
  });
}

async function expectPositions(flow: FlowPage, action: string, expected: string[], hint: string) {
  await flow.expect(action, () => flow.positions(), expected, { said: list, hint });
}

/** 拖 (dx, dy) 以后节点应该在的位置。拖动从越过阈值开始算，允许差 3 像素 */
function near(actual: { x: number; y: number }, x: number, y: number) {
  return Math.abs(actual.x - x) <= 3 && Math.abs(actual.y - y) <= 3;
}

const START = ['approval (32, 260)', 'lookup (80, 148)', 'question (32, 36)'];
const spot = ({ x, y }: { x: number; y: number }) => `(${Math.round(x)}, ${Math.round(y)})`;

/** 画布上的节点数和侧栏的对不上时，问题在传给画布的列表，不在各个回调里 */
async function sameNodes(flow: FlowPage, hint: string): Promise<string> {
  const drawn = (await flow.nodes()).length;
  const counted = await readout(flow, '节点');
  return counted === String(drawn)
    ? hint
    : `去看：Canvas.tsx 里传给 ReactFlow 的 nodes。画布上有 ${drawn} 个节点，侧栏数出 ${counted} 个，两边用的不是同一份`;
}

requirement('拖动节点后将新位置写回节点列表', async (flow) => {
  const hint = lesson.where('onNodesChange');
  await flow.watchHidden();
  const held = await flow.dragNode('question', 160, 60, { hold: true });
  const during = await flow.node('question');
  if (!near(during, 192, 96))
    flow.fail(
      '按住节点 question 往右拖 160、往下拖 60，还没有松手。',
      '节点跟着指针，在 (192, 96) 附近',
      `节点在 ${spot(during)}`,
      hint,
    );
  const hidden = await flow.hiddenTimes();
  if (hidden > 0)
    flow.fail(
      '按住节点 question 往右拖 160、往下拖 60，途中移动 4 次。',
      '节点一直看得见',
      `节点被画布藏起来 ${hidden} 次，接在上面的连线也跟着消失。节点对象里没有画布量到的尺寸时，画布会先藏起它重新量`,
      hint,
    );
  await flow.page.up(held);
  await flow.page.settle();
  await flow.dragNode('lookup', 40, 80);
  const [question, lookup, approval] = [
    await flow.node('question'),
    await flow.node('lookup'),
    await flow.node('approval'),
  ];
  if (
    !near(question, 192, 96) ||
    !near(lookup, 120, 228) ||
    approval.x !== 32 ||
    approval.y !== 260
  )
    flow.fail(
      '松手后，又把 lookup 往右拖 40、往下拖 80。',
      'question 在 (192, 96) 附近，lookup 在 (120, 228) 附近，approval 还在 (32, 260)',
      `question 在 ${spot(question)}，lookup 在 ${spot(lookup)}，approval 在 ${spot(approval)}`,
      hint,
    );
  await flow.expect(
    '按住没有选中的 lookup 拖动，松手后看选中状态。',
    () => flow.selected(),
    ['lookup'],
    {
      said: (ids) => `选中的节点是：${list(ids)}`,
      hint,
    },
  );
});

/** 按键没有让节点移动时，是画布没有响应键盘，还是变更没有写回 */
async function keyHint(flow: FlowPage): Promise<string> {
  const responds = await flow.page.run(() => {
    const node = document.querySelector<HTMLElement>('.react-flow__node')!;
    // 关掉键盘操作以后，画布不再给节点附操作说明
    return node.tabIndex >= 0 && node.hasAttribute('aria-describedby');
  });
  return responds
    ? lesson.where('onNodesChange')
    : '去看：Canvas.tsx 里传给 ReactFlow 的属性。画布没有响应键盘，是不是写了 disableKeyboardA11y 或 nodesFocusable={false}';
}

requirement('选中的节点可以用方向键移动，框选的节点一起移动，侧栏显示选中数量', async (flow) => {
  const hint = lesson.where('onNodesChange');
  await flow.clickNode('lookup');
  await flow.expect('点一下节点 lookup。', () => flow.selected(), ['lookup'], {
    said: (ids) => `选中的节点是：${list(ids)}`,
    hint,
  });
  await flow.expect('点一下节点 lookup。', () => readout(flow, '选中'), '1', {
    said: (value) => `侧栏的「选中」是 ${value}`,
  });
  await flow.page.press('ArrowRight');
  await flow.page.press('ArrowRight');
  await flow.page.press('ArrowDown', 'Shift');
  await expectPositions(
    flow,
    '选中 lookup 后按两次右方向键（每次 5），再按 Shift 加下方向键（一次 20）。',
    ['approval (32, 260)', 'lookup (90, 168)', 'question (32, 36)'],
    await keyHint(flow),
  );
  await flow.page.run(() =>
    document.querySelector<HTMLElement>('.react-flow__node[data-id="question"]')!.focus(),
  );
  await flow.page.press('Enter');
  await flow.expect(
    '不用鼠标，把焦点移到节点 question 上按回车。',
    () => flow.selected(),
    ['question'],
    { said: (ids) => `选中的节点是：${list(ids)}`, hint },
  );
  await flow.page.press('Escape');
  await flow.expect('再按 Escape。', () => readout(flow, '选中'), '0', {
    said: (value) => `侧栏的「选中」是 ${value}`,
    hint,
  });

  await flow.restart();
  await flow.selectArea({ x: 8, y: 8 }, { x: 330, y: 215 });
  await flow.expect(
    '按住 Shift 从画布空白处拖出一个选框，框住 question 和 lookup。',
    () => flow.selected(),
    ['lookup', 'question'],
    { said: (ids) => `选中的节点是：${list(ids)}`, hint },
  );
  await flow.expect('框住两个节点。', () => readout(flow, '选中'), '2', {
    said: (value) => `侧栏的「选中」是 ${value}`,
  });
  await flow.dragNode('lookup', 120, 40);
  const [question, lookup, approval] = [
    await flow.node('question'),
    await flow.node('lookup'),
    await flow.node('approval'),
  ];
  if (
    !near(lookup, 200, 188) ||
    lookup.x - question.x !== 48 ||
    lookup.y - question.y !== 112 ||
    approval.x !== 32
  )
    flow.fail(
      '按住选区往右拖 120、往下拖 40。',
      'question 和 lookup 一起移动，在 (152, 76) 和 (200, 188) 附近，相对位置不变；approval 不动',
      `question 在 ${spot(question)}，lookup 在 ${spot(lookup)}，approval 在 ${spot(approval)}`,
      hint,
    );
});

requirement('删除节点时相连的连线一起删掉，也能单独删除连线', async (flow) => {
  await flow.clickNode('lookup');
  await flow.page.click(await flow.center('.flow-name input', '「流程名称」输入框'));
  await flow.page.press('Backspace');
  await expectPositions(
    flow,
    '选中节点 lookup 后，在「流程名称」输入框里按退格键改字。',
    START,
    '在输入框里按键不该影响画布',
  );
  await flow.clickNode('lookup');
  await flow.page.press('Delete');
  await expectPositions(
    flow,
    '选中节点 lookup，按 Delete。',
    ['approval (32, 260)', 'question (32, 36)'],
    lesson.where('onNodesChange'),
  );
  await expectLinks(
    flow,
    '删除 lookup 以后，看接在它上面的 question → lookup。',
    [],
    lesson.where('onEdgesChange'),
  );
  await flow.expect('删除 lookup 以后看侧栏。', () => readout(flow, '节点'), '2', {
    said: (value) => `侧栏的「节点」是 ${value}`,
  });

  await flow.restart();
  const hint = lesson.where('onEdgesChange');
  await flow.clickEdge();
  await flow.expect(
    '点一下 question → lookup 这条连线。',
    () => flow.page.run(() => document.querySelectorAll('.react-flow__edge.selected').length),
    1,
    { said: (count) => `有 ${count} 条连线是选中的样子`, hint },
  );
  await flow.page.press('Backspace');
  await expectLinks(flow, '选中连线后按退格键。', [], hint);
  await expectPositions(flow, '删除连线以后看节点。', START, hint);
});

requirement('连线时保留已有边并且只添加一条同向连线', async (flow) => {
  const hint = lesson.where('onConnect');
  await flow.connect('lookup', 'approval');
  await expectLinks(
    flow,
    '从 lookup 的输出端口拖一条线到 approval。',
    ['question → lookup', 'lookup → approval'],
    hint,
  );
  await flow.connect('question', 'approval');
  await flow.connect('question', 'approval');
  await expectLinks(
    flow,
    '再从 question 拖线到 approval，同样的线拖两次。',
    ['question → lookup', 'lookup → approval', 'question → approval'],
    hint,
  );
});

requirement('平移和缩放后把三个视口字段一起写回', async (flow) => {
  const hint = lesson.where('onViewportChange');
  await flow.clickButton('放大');
  await flow.expect(
    '点画布左下角的「放大」。',
    async () => Math.round((await flow.viewport()).zoom * 100),
    120,
    { said: (zoom) => `画布的缩放是 ${zoom}%`, hint },
  );
  const before = await flow.viewport();
  await flow.dragBy(await flow.canvasPoint(600, 100), 70, 140);
  const after = await flow.viewport();
  const moved = { x: after.x - before.x, y: after.y - before.y };
  if (!near(moved, 70, 140) || after.zoom !== before.zoom)
    flow.fail(
      '按住画布空白处往右拖 70、往下拖 140。',
      '画布平移 (70, 140) 左右，缩放还是 120%',
      `画布平移了 ${spot(moved)}，缩放是 ${Math.round(after.zoom * 100)}%`,
      hint,
    );
  await flow.expect(
    '平移和缩放以后看侧栏。',
    async () => [await readout(flow, '缩放'), await readout(flow, '平移')],
    ['120%', `${Math.round(after.x)}, ${Math.round(after.y)}`],
    { said: ([zoom, pan]) => `侧栏的「缩放」是 ${zoom}，「平移」是 ${pan}`, hint },
  );
});

requirement(
  '只在放置模式中放一张备注，平移、缩放以后也落在点击的位置，编号不重复',
  async (flow) => {
    const hint = lesson.where('usePlaceNote', 'placeNote', 'placeAt', 'addNote');
    await flow.clickButton('放大');
    await flow.clickButton('放大');
    await flow.dragBy(await flow.canvasPoint(640, 60), 60, 90);
    const { zoom } = await flow.viewport();
    if (zoom < 1.4)
      flow.fail(
        '点两次「放大」。',
        '画布的缩放是 144%',
        `缩放是 ${Math.round(zoom * 100)}%`,
        lesson.where('onViewportChange'),
      );
    const known = (await flow.nodes()).map((node) => node.id);
    await flow.clickButton('添加备注');
    const target = { x: 520, y: 330 };
    await flow.page.click(await flow.canvasPoint(target.x, target.y));
    const added = (await flow.nodes()).filter((node) => !known.includes(node.id));
    if (added.length !== 1)
      flow.fail(
        '点「添加备注」，再点画布空白处。',
        '多出一张备注',
        `多出 ${added.length} 个节点`,
        await sameNodes(flow, hint),
      );
    // 放好以后提示条收起，画布在窗口里的位置会变，所以都从画布左上角算
    const box = (await flow.box(`.react-flow__node[data-id="${added[0]!.id}"]`))!;
    const pane = (await flow.box('.react-flow__pane'))!;
    const corner = { x: box.x - pane.x, y: box.y - pane.y };
    if (Math.abs(corner.x - target.x) > 1.5 || Math.abs(corner.y - target.y) > 1.5)
      flow.fail(
        '画布平移过、放大到 144% 以后，在画布左上角往里 (520, 330) 像素的地方点一下，放置备注。',
        '备注的左上角落在点的地方',
        `备注的左上角在画布左上角往里 ${spot(corner)}`,
        hint,
      );

    await flow.restart();
    const addHint = lesson.where('addNote', 'place', 'placeAt');
    const count = async (action: string, expected: number) =>
      flow.expect(action, async () => (await flow.nodes()).length, expected, {
        said: (value) => `画布上有 ${value} 个节点`,
        hint: await sameNodes(flow, addHint),
      });
    await flow.page.click(await flow.canvasPoint(420, 80));
    await count('没有点「添加备注」，直接点画布空白处。', 3);
    await flow.clickButton('添加备注');
    await flow.page.click(await flow.canvasPoint(420, 80));
    await count('点「添加备注」，再点画布空白处。', 4);
    await flow.page.click(await flow.canvasPoint(420, 200));
    await count('放好以后再点一次空白处，这时已经不在放置模式。', 4);
    await flow.clickButton('添加备注');
    await flow.clickButton('放在画布中央');
    await count('再点「添加备注」和「放在画布中央」。', 5);

    // 删掉先放的一张再放：用节点个数当编号就会和后一张重复
    const first = (await flow.nodes()).find(({ x, y }) => x > 300 && y < 120);
    if (!first) return flow.fail('在画布右上方放一张备注。', '那里有一张备注', '没有找到', addHint);
    await flow.clickNode(first.id);
    await flow.page.press('Delete');
    await flow.clickButton('添加备注');
    await flow.page.click(await flow.canvasPoint(420, 80));
    await count('删掉先放的那张备注，再放一张。', 5);
    const ids = (await flow.nodes()).map((node) => node.id);
    if (new Set(ids).size !== ids.length)
      flow.fail(
        '删掉先放的那张备注，再放一张。',
        '五个节点的 id 各不相同',
        ids.join('、'),
        addHint,
      );
  },
);

requirement('恢复快照时还原节点、连线和视口，节点种类不变，不带回选中状态', async (flow) => {
  const hint = lesson.where('restore', 'save');
  await flow.dragNode('question', 200, 30);
  await flow.connect('lookup', 'approval');
  await flow.clickButton('放大');
  await flow.dragBy(await flow.canvasPoint(640, 60), 40, 20);
  await flow.clickNode('question');
  await flow.clickButton('保存快照');
  const saved = { positions: await flow.positions(), viewport: await flow.viewport() };

  await flow.dragNode('lookup', 60, 90);
  await flow.clickEdge();
  await flow.page.press('Delete');
  await flow.clickButton('缩小');
  await flow.clickButton('添加备注');
  await flow.clickButton('放在画布中央');
  if ((await flow.positions()).join() === saved.positions.join())
    flow.fail(
      '保存以后拖动节点、删除连线、放一张备注。',
      '画布和保存时不一样',
      '画布没有变',
      lesson.where('onNodesChange'),
    );
  await flow.clickButton('恢复快照');
  const action = '保存快照以后拖动节点、删掉一条连线、缩小画布、放一张备注，再点「恢复快照」。';
  await expectPositions(flow, action, saved.positions, hint);
  await expectLinks(flow, action, ['question → lookup', 'lookup → approval'], hint);
  await flow.expect(action, () => flow.viewport(), saved.viewport, {
    said: ({ x, y, zoom }) => `平移 ${spot({ x, y })}，缩放 ${Math.round(zoom * 100)}%`,
    hint,
  });
  await flow.expect(
    '保存快照时 question 是选中的，恢复以后看选中状态。',
    () => readout(flow, '选中'),
    '0',
    { said: (value) => `侧栏的「选中」是 ${value}`, hint },
  );
  await flow.expect(
    '恢复以后看节点上的端口：question 是输入节点，approval 是输出节点，各只有一个端口。',
    () =>
      flow.page.run(() =>
        [...document.querySelectorAll('.react-flow__node')]
          .map(
            (node) =>
              `${node.getAttribute('data-id')} ${node.querySelectorAll('.react-flow__handle').length} 个`,
          )
          .toSorted(),
      ),
    ['approval 1 个', 'lookup 2 个', 'question 1 个'],
    { said: (value) => `端口数是 ${list(value)}`, hint },
  );
  await flow.clickEdge();
  await flow.clickButton('保存快照');
  await flow.page.click(await flow.canvasPoint(600, 420));
  await flow.clickButton('恢复快照');
  await flow.expect(
    '选中一条连线，保存快照，点空白处取消选中，再恢复。',
    () => flow.page.run(() => document.querySelectorAll('.react-flow__edge.selected').length),
    0,
    { said: (value) => `有 ${value} 条连线是选中的样子`, hint },
  );
});

requirement(
  '拖动、方向键移动、删除、连线、放备注和恢复快照各占一步撤销，选中不占，并且可以重做',
  async (flow) => {
    const recordHint = lesson.where('onNodesChange');
    await flow.dragNode('question', 180, 40);
    const moved = await flow.positions();
    if (moved.join() === START.join())
      flow.fail('拖动 question。', '节点移动了', '节点没有动', recordHint);
    await flow.clickButton('撤销');
    await expectPositions(
      flow,
      '拖动 question 一次（途中有好几批位置变更），点一次「撤销」。',
      START,
      recordHint,
    );
    await flow.clickButton('重做');
    await expectPositions(flow, '再点一次「重做」。', moved, lesson.where('redo'));

    await flow.clickNode('lookup');
    await flow.page.press('ArrowRight');
    await flow.expect(
      '选中 lookup 按一次右方向键。',
      async () => (await flow.node('lookup')).x,
      85,
      {
        said: (x) => `lookup 的横坐标是 ${x}`,
        hint: await keyHint(flow),
      },
    );
    await flow.clickButton('撤销');
    await expectPositions(flow, '用方向键移动 lookup 一次，点一次「撤销」。', moved, recordHint);

    await flow.clickNode('lookup');
    await flow.page.press('Delete');
    await flow.expect('选中 lookup 按 Delete。', async () => (await flow.nodes()).length, 2, {
      said: (value) => `画布上有 ${value} 个节点`,
      hint: recordHint,
    });
    await flow.clickButton('撤销');
    const action = '删除 lookup（连带删掉 question → lookup），点一次「撤销」。';
    const deleteHint = lesson.where('undo', 'onBeforeDelete');
    await expectPositions(flow, action, moved, deleteHint);
    await expectLinks(flow, action, ['question → lookup'], deleteHint);

    await flow.page.click(await flow.canvasPoint(600, 420));
    await flow.selectArea({ x: 8, y: 8 }, { x: 500, y: 215 });
    await flow.dragNode('lookup', 40, 30);
    if ((await flow.positions()).join() === moved.join())
      flow.fail('框选 question 和 lookup 后一起拖动。', '两个节点移动了', '没有动', recordHint);
    await flow.expect('撤销以后又拖动了节点。', () => flow.buttonDisabled('重做'), true, {
      said: (value) => (value ? '「重做」不能点' : '「重做」还能点'),
      hint: recordHint,
    });
    await flow.clickButton('撤销');
    await expectPositions(flow, '框选两个节点一起拖动，点一次「撤销」。', moved, recordHint);

    // 选区的外框盖着端口，先取消选中
    await flow.page.click(await flow.canvasPoint(600, 420));
    await flow.connect('lookup', 'approval');
    await expectLinks(
      flow,
      '从 lookup 拖线到 approval。',
      ['question → lookup', 'lookup → approval'],
      lesson.where('onConnect'),
    );
    await flow.clickButton('撤销');
    const connecting = '从 lookup 拖线到 approval，点一次「撤销」。';
    await expectLinks(flow, connecting, ['question → lookup'], lesson.where('onConnect'));
    await expectPositions(flow, connecting, moved, lesson.where('onConnect'));

    // 刚撤销过，「重做」能点。图没有变的操作要是也记了一步，「重做」就作废了
    for (const [what, act, where] of [
      [
        '把 question → lookup 原样再连一次',
        () => flow.connect('question', 'lookup'),
        lesson.where('onConnect'),
      ],
      [
        '什么都没选中时按 Delete',
        async () => {
          await flow.page.click(await flow.canvasPoint(600, 420));
          await flow.page.press('Delete');
        },
        lesson.where('onBeforeDelete'),
      ],
    ] as const) {
      await act();
      await flow.expect(
        `撤销以后，${what}。图没有变，不该占一步。`,
        () => flow.buttonDisabled('重做'),
        false,
        { said: (value) => (value ? '「重做」不能点了' : '「重做」还能点'), hint: where },
      );
    }

    await flow.clickButton('保存快照');
    await flow.dragNode('approval', 90, 40);
    const beforeRestore = await flow.positions();
    await flow.clickButton('恢复快照');
    await expectPositions(
      flow,
      '保存快照，拖动 approval，再恢复。',
      moved,
      lesson.where('restore'),
    );
    await flow.clickButton('撤销');
    await expectPositions(
      flow,
      '保存快照，拖动 approval，恢复快照，再点一次「撤销」。',
      beforeRestore,
      lesson.where('restore'),
    );
    await flow.clickButton('撤销');

    await flow.clickButton('添加备注');
    await flow.clickButton('放在画布中央');
    await flow.clickButton('撤销');
    await expectPositions(flow, '放一张备注，点一次「撤销」。', moved, lesson.where('addNote'));

    await flow.clickNode('approval');
    await flow.clickNode('lookup');
    await flow.clickButton('撤销');
    await expectPositions(
      flow,
      '这时只剩最早拖动 question 那一步。依次点选 approval 和 lookup，再点一次「撤销」。',
      START,
      recordHint,
    );

    const held = await flow.dragNode('question', 160, 60, { hold: true });
    await flow.page.press('z', 'Control');
    const during = await flow.node('question');
    await flow.page.up(held);
    if (!near(during, 192, 96))
      flow.fail(
        '按住 question 拖到一半，不松手，按 Ctrl + Z。',
        '这时撤销不起作用，节点还跟着指针，在 (192, 96) 附近',
        `节点在 ${spot(during)}`,
        lesson.where('undo'),
      );
  },
);

requirement('拖动一个节点时其余节点和侧栏都不重新渲染', async (flow) => {
  const from = await flow.nodeCenter('question');
  await flow.page.move(from);
  await flow.page.down(from);
  // 刚开始拖的时候节点被选中，侧栏的选中数量要变，不算在里面
  await flow.page.move({ x: from.x + 3, y: from.y });
  await flow.page.settle();
  const before = await flow.node('question');
  await flow.startCounting();
  for (let step = 1; step <= 10; step++) {
    await flow.page.move({ x: from.x + 3 + step * 8, y: from.y + step * 3 });
    await flow.page.settle();
  }
  const report = await flow.stopCounting();
  const after = await flow.node('question');
  await flow.page.up({ x: from.x + 83, y: from.y + 30 });
  const action = '按住 question 移动 10 次，数每个组件重新渲染的次数。';
  if (after.x - before.x < 70)
    flow.fail(action, '节点跟着移动 80 像素', `节点移动了 ${Math.round(after.x - before.x)} 像素`);
  const others = [...new Set([...Object.keys(report.nodes), ...Object.keys(report.mounts)])]
    .filter((id) => id !== 'question')
    .toSorted();
  const remounted = Object.values(report.mounts).some((times) => times > 0);
  if (others.length > 0 || remounted)
    flow.fail(
      action,
      'lookup 和 approval 一次也不渲染，也没有节点被卸载重建',
      others.length > 0
        ? others
            .map((id) =>
              report.mounts[id]
                ? `${id} 卸载重建了 ${report.mounts[id]} 次`
                : `${id} 重新渲染了 ${report.nodes[id]} 次`,
            )
            .join('，')
        : `question 卸载重建了 ${report.mounts['question']} 次`,
      remounted
        ? '去看：传给 ReactFlow 的 nodeTypes 是不是每次渲染都新建'
        : '去看：每次渲染是不是都给节点换了新的 data',
    );
  if (report.aside > 0)
    flow.fail(
      action,
      '侧栏一次也不渲染：节点数、选中数、连线和视口都没有变',
      `侧栏渲染了 ${report.aside} 次`,
      lesson.where('Sidebar'),
    );
});
