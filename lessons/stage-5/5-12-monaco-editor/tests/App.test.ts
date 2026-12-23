import { join } from 'node:path';
import type * as Monaco from 'monaco-editor';
import { fail, setupJudge, type JudgePage } from '../dev/judge.ts';

const target = process.env['LESSON_TARGET'] ?? join(import.meta.dirname, '..', 'solution');
const command = process.platform === 'darwin' ? 'Meta' : 'Control';
const HEAVY = 500_000;

declare global {
  interface Window {
    monaco?: typeof Monaco;
  }
}

type FieldError = { pointer: string; message: string };
/** 判题服务收到的保存请求，和它要返回的字段错误 */
const saves = new WeakMap<JudgePage, { name: string; text: string }[]>();
const answers = new WeakMap<JudgePage, FieldError[]>();
/** 扣住保存请求，不让它马上回来 */
const holds = new WeakMap<JudgePage, Promise<void>>();

const requirement = setupJudge({
  target,
  size: { width: 1200, height: 1100 },
  async prepare(judge) {
    const received: { name: string; text: string }[] = [];
    saves.set(judge, received);
    judge.server.api = (request, response) => {
      void (async () => {
        let text = '';
        for await (const chunk of request) text += String(chunk);
        received.push({ name: request.url!.split('/').at(-1)!, text });
        await holds.get(judge);
        const errors = answers.get(judge) ?? [];
        response
          .writeHead(errors.length ? 422 : 200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ errors }));
      })();
    };
    // Monaco 自带的开关：把 API 挂到 window.monaco，判题用它读视图和模型
    await judge.page.beforeLoad(`{
      let environment = { globalAPI: true };
      Object.defineProperty(window, 'MonacoEnvironment', {
        get: () => environment,
        set(value) { environment = Object.assign(value ?? {}, { globalAPI: true }); },
      });
    }`);
  },
});

const host = 'src/ui/EditorHost.tsx';
const session = 'src/ui/editor/session.ts';
const problemsFile = 'src/ui/editor/problems.ts';
const language = 'src/ui/editor/template-language.ts';
const parameters = 'src/approval/parameters.ts';

const saved = {
  kbId: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimitYuan: 600,
  nights: 2,
};
const json = (changes: object) => JSON.stringify({ ...saved, ...changes }, null, 2);

const listItems = (judge: JudgePage, label: string) =>
  judge.page.run(
    (name: string) =>
      [...document.querySelectorAll(`[aria-label="${name}"] li`)].map((item) =>
        item.textContent.trim(),
      ),
    label,
  );
const say = (items: string[]) => (items.length ? items.join('；') : '一条也没有');

/** 草稿同步以后再点「保存」。「参数改动」列表在按钮上方，多一行少一行都会让按钮移位，不等它更新完，鼠标会点空 */
async function saveSynced(
  judge: JudgePage,
  did: string,
  expected: string,
  accept: (items: string[]) => boolean,
) {
  await judge.expect(
    { did, expected, look: judge.where(session, 'model.onDidChangeContent(') },
    () => listItems(judge, '参数改动'),
    accept,
    say,
  );
  await judge.click('保存');
}

const noticeText = (judge: JudgePage) =>
  judge.page.run(() => document.querySelector('.actions p')?.textContent ?? '');
const savedText = (judge: JudgePage) =>
  judge.page.run(() => document.querySelector('[aria-label="已保存参数"]')?.textContent ?? '');

const heavy = ({ path, bytes }: { path: string; bytes: number }) =>
  path.endsWith('.js') && bytes > HEAVY * 4;

/** 打开页面，还没有点「编辑」时不应该下载 Monaco */
async function openPage(judge: JudgePage) {
  await judge.page.goto(judge.url);
  await judge.page.settle();
  const early = judge.server.requests.filter(heavy);
  if (early.length)
    fail({
      did: '只打开页面，还没有点「编辑」',
      expected: '不下载 Monaco',
      actual: `已经下载了 ${early.map(({ path }) => path).join('、')}`,
      look: judge.where('src/ui/editor-loader.ts', 'loadEditor'),
    });
}

/** 让编辑器下载失败，页面停在普通文本框 */
async function openPlain(judge: JudgePage) {
  judge.server.gate = ({ path, bytes }) => !(path.endsWith('.js') && bytes > HEAVY && opened);
  let opened = false;
  await openPage(judge);
  opened = true;
  await judge.click('编辑');
}

async function writePlain(judge: JudgePage, text: string) {
  const found = await judge.page.run(() => {
    const box = document.querySelector<HTMLTextAreaElement>('textarea.plain-editor');
    box?.focus();
    box?.select();
    return Boolean(box);
  });
  if (!found)
    fail({
      did: '编辑器下载失败时，想在普通文本框里改内容',
      expected: '页面上有普通文本框',
      actual: '没有找到文本框',
      look: judge.where(host, 'plain-editor'),
    });
  await judge.page.type(text);
}

const hasEditor = () =>
  Boolean(document.querySelector('.monaco-editor .view-line') && window.monaco);

/** 打开编辑区，等 Monaco 的视图出来 */
async function openEditor(judge: JudgePage, file?: string) {
  await judge.click('编辑');
  if (file) await judge.click(file);
  await judge.expect(
    {
      did: '点「编辑」打开编辑区',
      expected: '几秒之内看到 Monaco 编辑器和文件内容',
      look: `${judge.where(host, 'useEffect(() => {')}；${judge.where(session, 'show(')}`,
    },
    () => judge.page.run(hasEditor),
    Boolean,
    () => `没有看到编辑器。页面上的报错：${judge.page.problems[0]?.split('\n')[0] ?? '没有报错'}`,
  );
}

/** 当前显示的那个编辑视图 */
const editorText = (judge: JudgePage) =>
  judge.page.run(() => {
    const view = window.monaco!.editor.getEditors().find((one) => one.getDomNode()?.offsetParent);
    return view?.getModel()?.getValue() ?? '';
  });

/** 选中文件里的一段原文，用键盘输入新的文字。两段开头相同的部分不动，免得碰到引号自动配对 */
async function retype(judge: JudgePage, find: string, text: string) {
  let same = 0;
  while (same < find.length && find[same] === text[same]) same++;
  await judge.page.run(
    (wanted: string, skip: number) => {
      const view = window
        .monaco!.editor.getEditors()
        .find((one) => one.getDomNode()?.offsetParent)!;
      const model = view.getModel()!;
      const at = model.getValue().indexOf(wanted);
      if (at < 0) throw new Error(`编辑器里没有 ${wanted}`);
      const range = window.monaco!.Range.fromPositions(
        model.getPositionAt(at + skip),
        model.getPositionAt(at + wanted.length),
      );
      view.setSelection(range);
      view.focus();
    },
    find,
    same,
  );
  if (same === text.length) await judge.page.press('Delete');
  else await judge.page.type(text.slice(same));
}

const problemTitle = (judge: JudgePage) =>
  judge.page.run(() => document.querySelector('[aria-label="问题"] strong')?.textContent ?? '');

requirement(
  '保存时检查点下那一刻的内容：不合要求就拒绝并保留旧值，合格才成为新版本',
  async (judge) => {
    const look = judge.where(parameters, 'checkParameters');
    await openPlain(judge);
    const refused: [string, string, RegExp][] = [
      ['把金额改成 980', json({ nightlyLimitYuan: 980 }), /650/],
      ['把金额写成带引号的 "650"', json({ nightlyLimitYuan: '650' }), /650|整数|数字/],
      ['删掉 nights 字段', json({ nights: undefined }), /nights|晚数/],
      ['JSON 只写了一半', '{ "nights": ', /JSON|格式|括号/],
    ];
    for (const [did, text, hint] of refused) {
      await writePlain(judge, text);
      await judge.click('保存');
      await judge.expect(
        { did: `${did}，马上点「保存」`, expected: '页面提示没有保存，并说出哪里不对', look },
        () => noticeText(judge),
        (notice) => hint.test(notice) && !/已保存/.test(notice),
        (notice) => (notice ? `提示是「${notice}」` : '没有任何提示'),
      );
      const kept = await savedText(judge);
      if (kept !== json({}))
        fail({
          did: `${did}，点「保存」之后看左侧「已保存的参数」`,
          expected: '还是原来的 600 元',
          actual: kept,
          look,
        });
    }
    await writePlain(judge, json({ nightlyLimitYuan: 650 }));
    await judge.click('保存');
    await judge.expect(
      { did: '金额改成 650 后点「保存」', expected: '左侧「已保存的参数」变成 650 元', look },
      () => savedText(judge),
      (text) => text === json({ nightlyLimitYuan: 650 }),
    );
    const sent = saves.get(judge)!;
    if (sent.length !== 1)
      fail({
        did: '四份不合要求的草稿和一份合格的草稿，各点了一次「保存」',
        expected: '只有合格的那一份发给服务端',
        actual: `服务端收到 ${sent.length} 次请求`,
        look,
      });
  },
);

requirement('按字段列出改动，只改缩进不算改动，每个字段可以单独撤回', async (judge) => {
  const look = judge.where(parameters, 'changedFields');
  const changes = () => listItems(judge, '参数改动');
  await openPlain(judge);
  await writePlain(judge, JSON.stringify(Object.fromEntries(Object.entries(saved).toReversed())));
  await judge.expect(
    { did: '把 JSON 压成一行，字段倒过来写，值都没变', expected: '改动列表是空的', look },
    async () => ({
      items: await changes(),
      title: await judge.page.run(
        () => document.querySelector('[aria-label="参数改动"] strong')?.textContent ?? '',
      ),
    }),
    ({ items, title }) => items.length === 0 && title.includes('没有变化'),
    ({ items, title }) => `${title}：${say(items)}`,
  );
  await writePlain(judge, json({ nightlyLimitYuan: 650, nights: 3 }));
  await judge.expect(
    {
      did: '金额改成 650，晚数改成 3',
      expected: '列出两个字段，各自写着改之前和改之后的值',
      look,
    },
    changes,
    (items) =>
      items.length === 2 &&
      /nightlyLimitYuan.*600.*650/.test(items.join()) &&
      /nights.*2.*3/.test(items.join()),
    say,
  );
  await judge.click('撤回 nights');
  await judge.expect(
    { did: '点「撤回 nights」', expected: '晚数回到 2，金额仍是 650，只剩一处改动', look },
    changes,
    (items) => items.length === 1 && /nightlyLimitYuan.*600.*650/.test(items[0]!),
    say,
  );
  await writePlain(judge, '{ "nights": ');
  await judge.expect(
    { did: 'JSON 只写了一半', expected: '说明暂时不能按字段比较，页面不报错', look },
    () =>
      judge.page.run(
        () => document.querySelector('[aria-label="参数改动"] strong')?.textContent ?? '整页没了',
      ),
    (title) => title.includes('没写完'),
  );
});

requirement(
  '打开编辑区才下载编辑器，关掉之后才下载完的不再创建，下载失败时先用普通文本框',
  async (judge) => {
    const { page, server } = judge;
    const loader = judge.where('src/ui/editor-loader.ts', 'loadEditor');
    const effect = judge.where(host, 'useEffect(() => {');
    await openPage(judge);

    // 扣住 Monaco 的代码，打开之后马上关掉，再放行
    const release = Promise.withResolvers<void>();
    server.gate = (asset) => (heavy(asset) ? release.promise : undefined);
    const button = await judge.center(
      (name) => [...document.querySelectorAll('button')].find((one) => one.textContent === name),
      '编辑',
    );
    await page.move(button!);
    await judge.expect(
      {
        did: '把鼠标移到「编辑」按钮上，还没有点',
        expected: '开始下载 Monaco 的代码',
        look: judge.where('src/ui/editor-loader.ts', 'preloadEditor'),
      },
      () => Promise.resolve(server.requests.filter(heavy).length),
      (count) => count > 0,
      () => '没有发出下载请求',
    );
    await judge.click('编辑');
    await judge.expect(
      { did: '点「编辑」', expected: '开始下载 Monaco 的代码', look: `${loader}；${effect}` },
      () => Promise.resolve(server.requests.filter(heavy).length),
      (count) => count > 0,
      () => '没有发出下载请求',
    );
    await judge.click('关闭编辑区');
    release.resolve();
    await judge.expect(
      { did: '关掉编辑区之后，Monaco 才下载完', expected: '下载好的代码照常执行', look: effect },
      () => page.run(() => Boolean(window.monaco)),
      Boolean,
      () => '没有执行',
    );
    await judge.passTimers(100);
    const late = await page.run(() => ({
      views: window.monaco!.editor.getEditors().length,
      models: window.monaco!.editor.getModels().length,
    }));
    if (late.views || late.models)
      fail({
        did: '点「编辑」后马上关闭编辑区，Monaco 随后才下载完',
        expected: '这一次打开已经结束，不再创建视图和模型',
        actual: `还是创建了 ${late.views} 个视图、${late.models} 个模型`,
        look: `${effect}，清理函数要留下记号`,
      });

    // 换一次页面：第一次下载失败，重试成功
    let broken = true;
    server.gate = (asset) => !(heavy(asset) && broken);
    await page.goto(judge.url);
    await judge.click('编辑');
    await judge.expect(
      {
        did: '下载 Monaco 时服务端返回 503',
        expected: '页面说明加载失败，留着普通文本框',
        look: effect,
      },
      () =>
        page.run(() => ({
          alert: document.querySelector('.editor-note[role="alert"]')?.textContent ?? '',
          plain: Boolean(document.querySelector('textarea.plain-editor')),
        })),
      ({ alert, plain }) => alert.includes('失败') && plain,
      ({ alert, plain }) =>
        `${alert ? `提示「${alert}」` : '没有失败提示'}，${plain ? '有' : '没有'}文本框`,
    );
    const verdict = await problemTitle(judge);
    if (verdict.includes('没有发现问题'))
      fail({
        did: '编辑器没有下载下来，看「问题」区域',
        expected: '说明还没有检查',
        actual: `写着「${verdict}」`,
        look: judge.where('src/App.tsx', 'const verdicts'),
      });
    await writePlain(judge, json({ nights: 4 }));
    broken = false;
    await judge.click('重试加载');
    await judge.expect(
      {
        did: '在文本框里把晚数改成 4，点「重试加载」，这次下载成功',
        expected: '出现 Monaco 编辑器，内容是刚改的草稿',
        look: `${loader}；${effect}`,
      },
      async () => ((await page.run(hasEditor)) ? editorText(judge) : '没有出现编辑器'),
      (text) => text === json({ nights: 4 }),
      (text) => (text.startsWith('{') ? `编辑器里是 ${text}` : text),
    );
  },
);

requirement('切换文件保留光标和撤销历史，关闭编辑区后视图和模型全部释放', async (judge) => {
  const { page } = judge;
  await page.goto(judge.url);
  await openEditor(judge);
  const show = judge.where(session, 'show(');
  const dispose = judge.where(session, 'dispose() {');
  await retype(judge, '"nights": 2', '"nights": 3');
  const position = () =>
    page.run(() => {
      const view = window.monaco!.editor.getEditors().find((one) => one.getDomNode()?.offsetParent);
      const at = view?.getPosition();
      return at ? `第 ${at.lineNumber} 行第 ${at.column} 列` : '没有光标';
    });
  const before = await position();
  await judge.click('notice.prompt');
  await judge.expect(
    { did: '点文件 notice.prompt', expected: '编辑器换成通知模板', look: show },
    () => editorText(judge),
    (text) => text.startsWith('# 住宿报销通知'),
    (text) => `编辑器里是「${text.split('\n')[0]}」`,
  );
  await judge.click('parameters.json');
  await judge.expect(
    {
      did: '把晚数改成 3，切到 notice.prompt，再切回来',
      expected: `内容是改过的，光标还在${before}`,
      look: show,
    },
    async () => ({ text: await editorText(judge), at: await position() }),
    ({ text, at }) => text === json({ nights: 3 }) && at === before,
    ({ text, at }) =>
      `光标在${at}，内容${text === json({ nights: 3 }) ? '是改过的' : `是 ${text}`}`,
  );
  await page.run(() =>
    window
      .monaco!.editor.getEditors()
      .find((one) => one.getDomNode()?.offsetParent)
      ?.focus(),
  );
  await page.press('z', command);
  await judge.expect(
    { did: '切回来以后按撤销', expected: '晚数回到 2', look: show },
    () => editorText(judge),
    (text) => text === json({}),
  );

  await judge.click('比较改动');
  await judge.expect(
    { did: '点「比较改动」', expected: '出现左右两份的差异视图', look: show },
    () => page.run(() => Boolean(document.querySelector('.monaco-diff-editor .view-line'))),
    Boolean,
    () => '没有出现',
  );
  const names = await page.run(() =>
    window
      .monaco!.editor.getEditors()
      .filter((one) => one.getDomNode()?.offsetParent)
      .map((one) => one.getOption(window.monaco!.editor.EditorOption.ariaLabel)),
  );
  if (names.length !== 2 || names.some((name) => !name) || names[0] === names[1])
    fail({
      did: '在差异视图里，看左右两个文本框的无障碍名称',
      expected: '各有各的名称，读屏软件念得出哪边是草稿',
      actual: names.map((name) => `「${name}」`).join('、'),
      look: judge.where(session, 'function keepName'),
    });
  await judge.click('编辑');
  await retype(judge, '"nights": 2', '"nights": 5');
  const { problems } = page;
  problems.length = 0;
  await judge.click('关闭编辑区');
  // 停止输入之后才触发的定时器，这时都该取消了
  await judge.passTimers(700);
  const left = await page.run(() => ({
    views: window.monaco!.editor.getEditors().length,
    models: window.monaco!.editor.getModels().map((model) => model.uri.path),
  }));
  if (left.views || left.models.length)
    fail({
      did: '编辑、比较、改字之后关闭编辑区',
      expected: '编辑视图、差异视图和它们用过的模型都释放',
      actual: `还剩 ${left.views} 个视图、${left.models.length} 个模型：${left.models.join('、')}`,
      look: dispose,
    });
  if (problems.length)
    fail({
      did: '改了字马上关闭编辑区，再等 0.7 秒',
      expected: '没有定时器再去碰已经释放的模型',
      actual: `页面报错：${problems[0]!.split('\n')[0]}`,
      look: `${dispose}；${judge.where(problemsFile, 'clearTimeout')}`,
    });
  await openEditor(judge);
  await judge.expect(
    { did: '关闭前刚把晚数改成 5，重新打开编辑区', expected: '草稿还是 5', look: dispose },
    () => editorText(judge),
    (text) => text === json({ nights: 5 }),
  );
});

const issues = (judge: JudgePage) => listItems(judge, '问题');
const markers = (judge: JudgePage) =>
  judge.page.run(() =>
    window
      .monaco!.editor.getModelMarkers({})
      .map((marker) => `第 ${marker.startLineNumber} 行 ${marker.message}`),
  );

requirement('参数写错时在对应的行标出中文说明，改对就消失', async (judge) => {
  const { page } = judge;
  const look = `${judge.where('src/ui/editor/locate.ts', 'placeProblems')}；${judge.where(problemsFile, 'async function check')}`;
  await page.goto(judge.url);
  await openEditor(judge);
  const cases: [string, string, string, RegExp][] = [
    ['把金额改成 980', '600', '980', /^第 5 行.*650/],
    ['接着删掉第 4 行末尾的逗号', '"version": 2,', '"version": 2', /^第 [45] 行.*逗号/],
  ];
  for (const [did, find, text, hint] of cases) {
    await retype(judge, find, text);
    await judge.expect(
      { did, expected: '问题列表写出行号和中文说明', look },
      () => issues(judge),
      (items) => items.length > 0 && items.every((item) => hint.test(item)),
      say,
    );
    const marked = await markers(judge);
    if (!marked.some((marker) => hint.test(marker)) || marked.some((one) => !/[一-龥]/.test(one)))
      fail({
        did: `${did}，看编辑器里的波浪线`,
        expected: '同一行有波浪线，说明是中文，没有混进英文',
        actual: say(marked),
        look: judge.where(problemsFile, 'setModelMarkers'),
      });
  }
  await retype(judge, '"version": 2', '"version": 2,');
  await retype(judge, '980', '650');
  await judge.expect(
    { did: '补上逗号，金额改成 650', expected: '问题列表和波浪线都消失', look },
    async () => [...(await issues(judge)), ...(await markers(judge))],
    (items) => items.length === 0,
    say,
  );

  // 扣住 JSON worker：写错的那次检查一直没有结果，这时已经改对了
  const release = Promise.withResolvers<void>();
  const isWorker = ({ path }: { path: string }) => path.includes('json.worker');
  judge.server.gate = (asset) => (isWorker(asset) ? release.promise : undefined);
  await page.goto(judge.url);
  await openEditor(judge);
  await page.run(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const { editor } = window.monaco!;
    editor.onDidChangeMarkers(([uri]) => {
      const text = editor.getModel(uri!)?.getValue() ?? '';
      if (text.includes('650') && editor.getModelMarkers({ resource: uri! }).length)
        seen.push(text);
    });
  });
  await retype(judge, '600', '980');
  await judge.passTimers(500);
  await retype(judge, '980', '650');
  await judge.passTimers(500);
  release.resolve();
  // worker 按先后回答：下面这次有了结果，前面那次一定也回来了
  const last = () => issues(judge);
  await judge.passTimers(200);
  await retype(judge, '650', '980');
  await judge.expect(
    { did: '再把金额改成 980', expected: '第 5 行标出问题', look },
    last,
    (items) => items.length > 0 && /^第 5 行.*650/.test(items[0]!),
    say,
  );
  const stale = await page.run(() => (window as unknown as { seen: string[] }).seen.length);
  if (stale)
    fail({
      did: '金额改成 980，检查还没有结果时又改成 650，之前那次的结果这时才到',
      expected: '过期的结果丢掉，650 上没有波浪线',
      actual: '650 上画了波浪线，说的是 980 的问题',
      look: judge.where(problemsFile, 'async function check'),
    });

  judge.server.gate = (asset) => !isWorker(asset);
  await page.goto(judge.url);
  await openEditor(judge);
  await retype(judge, '600', '980');
  await judge.expect(
    {
      did: 'JSON worker 没有下载下来，把金额改成 980',
      expected: '「问题」区域说明有问题，或者检查没有做成，不写「没有发现问题」',
      look: judge.where(problemsFile, 'async function check'),
    },
    () => problemTitle(judge),
    (title) => title !== '' && !title.includes('没有发现问题'),
    (title) => `写着「${title}」`,
  );
});

/** 补全框里现在列着的名字。没有打开时是空的 */
const suggestions = (judge: JudgePage) =>
  judge.page.run(() =>
    [...document.querySelectorAll('.suggest-widget.visible .monaco-list-row')].map(
      (row) => row.querySelector('.label-name')?.textContent ?? '',
    ),
  );

async function typeBraces(judge: JudgePage) {
  await judge.page.run(() => {
    const view = window.monaco!.editor.getEditors().find((one) => one.getDomNode()?.offsetParent)!;
    const model = view.getModel()!;
    view.setPosition(model.getPositionAt(model.getValueLength()));
    view.focus();
  });
  await judge.page.press('{');
  await judge.page.press('{');
}

requirement('模板里输入 {{ 时列出这个文件能用的上游产物，重新打开也不重复', async (judge) => {
  const { page } = judge;
  const provider = judge.where(language, 'provideCompletionItems');
  const attach = judge.where(language, 'attachVariables');
  const found = ['search.limitYuan', 'search.title'];
  const all = ['draft.nightlyLimitYuan', 'draft.nights', ...found];
  await page.goto(judge.url);
  await openEditor(judge, 'notice.prompt');
  const expectNames = (did: string, names: string[], look: string) =>
    judge.expect(
      { did, expected: `补全框里正好是 ${names.join('、')}`, look },
      () => suggestions(judge),
      (items) => items.toSorted().join() === names.join(),
      say,
    );
  await judge.click('比较改动');
  await judge.expect(
    {
      did: '点「比较改动」',
      expected: '出现左右两份的差异视图',
      look: judge.where(session, 'openDiff'),
    },
    () => page.run(() => Boolean(document.querySelector('.monaco-diff-editor .view-line'))),
    Boolean,
    () => '没有出现',
  );
  await judge.click('编辑');
  await typeBraces(judge);
  await expectNames(
    '看一次「比较改动」再回到「编辑」，在 notice.prompt 末尾输入 {{',
    found,
    provider,
  );
  await page.type('ti');
  await expectNames('接着输入 ti', ['search.title'], provider);
  await page.press('Enter');
  await judge.expect(
    {
      did: '按回车选中 search.title',
      expected: '写成 {{search.title}}，花括号不多不少',
      look: provider,
    },
    () => editorText(judge),
    (text) => text.endsWith('\n{{search.title}}'),
    (text) => `最后一行是「${text.split('\n').at(-1)}」`,
  );
  await judge.click('summary.prompt');
  await typeBraces(judge);
  await expectNames('切到 summary.prompt，输入 {{', all, `${provider}；${attach}`);
  await judge.click('关闭编辑区');
  await openEditor(judge);
  await typeBraces(judge);
  await expectNames('关闭编辑区再打开，在 summary.prompt 里输入 {{', all, attach);
  await judge.click('notice.prompt');
  await typeBraces(judge);
  await expectNames('再切到 notice.prompt，输入 {{', found, provider);
});

requirement('模板变量和正文颜色不同，上游没有的变量在对应的行标出来', async (judge) => {
  const { page } = judge;
  await page.goto(judge.url);
  await openEditor(judge, 'notice.prompt');
  const color = (text: string) =>
    page.run((wanted: string) => {
      const spans = [...document.querySelectorAll('.monaco-editor .view-line span span')];
      const span = spans.find((one) => one.textContent.replaceAll('\u00a0', ' ').includes(wanted));
      return span ? getComputedStyle(span).color : `没有找到「${wanted}」`;
    }, text);
  await judge.expect(
    {
      did: '看 notice.prompt 第 3 行',
      expected: 'search.limitYuan 和后面的「元」颜色不同',
      look: judge.where(language, 'setMonarchTokensProvider'),
    },
    async () => ({ variable: await color('search.limitYuan'), text: await color('元。') }),
    ({ variable, text }) =>
      variable.startsWith('rgb') && text.startsWith('rgb') && variable !== text,
    ({ variable, text }) => `变量是 ${variable}，正文是 ${text}`,
  );
  const look = `${judge.where('src/ui/editor/locate.ts', 'placeProblems')}；${judge.where(problemsFile, 'async function check')}`;
  await retype(judge, 'search.limitYuan', 'draft.nights');
  await judge.expect(
    {
      did: '把 notice.prompt 第 3 行的变量换成 draft.nights，通知排在这一步前面，用不了它',
      expected: '问题列表和波浪线都指到第 3 行的 draft.nights',
      look,
    },
    async () => ({ items: await issues(judge), marked: await markers(judge) }),
    ({ items, marked }) =>
      items.length === 1 &&
      /^第 3 行.*draft\.nights/.test(items[0]!) &&
      marked.some((one) => /^第 3 行.*draft\.nights/.test(one)),
    ({ items, marked }) => `问题列表：${say(items)}。波浪线：${say(marked)}`,
  );
  await page.run(() => {
    const view = window.monaco!.editor.getEditors().find((one) => one.getDomNode()?.offsetParent)!;
    const model = view.getModel()!;
    view.setPosition(model.getPositionAt(model.getValue().indexOf('search.title') + 3));
    view.focus();
    view.trigger('judge', 'editor.action.showHover', {});
  });
  await judge.expect(
    {
      did: '光标放在 search.title 上，打开悬停说明',
      expected: '说明这个变量是什么，带着示例值「差旅与报销」',
      look: judge.where(language, 'provideHover'),
    },
    () =>
      page.run(() =>
        [...document.querySelectorAll('.monaco-hover')].map((one) => one.textContent).join(''),
      ),
    (text) => text.includes('差旅与报销'),
    (text) => (text ? `说明是「${text}」` : '没有出现说明'),
  );
  await page.press('Escape');

  await retype(judge, 'draft.nights', 'LimitYuan');
  await judge.expect(
    { did: '把变量改成 LimitYuan', expected: '第 3 行标出问题', look },
    () => issues(judge),
    (items) => items.length === 1 && /^第 3 行.*LimitYuan/.test(items[0]!),
    say,
  );
  await page.run(() =>
    window
      .monaco!.editor.getEditors()
      .find((one) => one.getDomNode()?.offsetParent)!
      .trigger('judge', 'editor.action.quickFix', {}),
  );
  await judge.expect(
    {
      did: '光标在 LimitYuan 上，打开快速修复',
      expected: '列出「改成 search.limitYuan」',
      look: judge.where(language, 'function attachVariables'),
    },
    () => page.run(() => document.querySelector('.action-widget')?.textContent ?? ''),
    (text) => text.includes('search.limitYuan'),
    (text) => (text ? `列出的是「${text}」` : '没有出现快速修复'),
  );
  await page.press('Escape');

  await retype(judge, '依据《', 'See《');
  await retype(judge, '# 住宿报销通知', '{{search.title');
  // 编辑器可能自动补上了 }}，删掉它
  if ((await editorText(judge)).startsWith('{{search.title}}'))
    await retype(judge, '{{search.title}}\n', '{{search.title\n');
  // 等改过的第 1 行画出来，再看颜色
  await judge.expect(
    { did: '把第 1 行换成 {{search.title', expected: '编辑器显示新的第 1 行', look },
    () => page.run(() => document.querySelector('.view-lines')?.textContent ?? ''),
    (text) => !text.includes('住宿报销通知') && text.includes('See'),
  );
  await judge.passTimers(50);
  await judge.expect(
    {
      did: '第 3 行开头改成 See，第 1 行换成 {{search.title，少写 }}',
      expected: '只有第 1 行受影响，第 3 行的 See 仍是正文的颜色',
      look: judge.where(language, 'setMonarchTokensProvider'),
    },
    async () => ({ variable: await color('search.title'), text: await color('See') }),
    ({ variable, text }) =>
      variable.startsWith('rgb') && text.startsWith('rgb') && variable !== text,
    ({ variable, text }) => `变量是 ${variable}，第 3 行的 See 是 ${text}`,
  );

  await judge.click('summary.prompt');
  await judge.expect(
    { did: '切到 summary.prompt，它的变量都有来源', expected: '问题列表是空的', look },
    () => issues(judge),
    (items) => items.length === 0,
    say,
  );
});

requirement('一键填入的内容按一次撤销就回到填入之前', async (judge) => {
  const { page } = judge;
  const look = judge.where(session, 'write(');
  await page.goto(judge.url);
  await openEditor(judge);
  await retype(judge, '"nights": 2', '"nights": 3');
  await judge.click('按酒店报价填 980 元');
  await judge.expect(
    { did: '手工把晚数改成 3，再点「按酒店报价填 980 元」', expected: '编辑器里是 980 元', look },
    () => editorText(judge),
    (text) => text === json({ nightlyLimitYuan: 980 }),
  );
  await page.run(() => window.monaco!.editor.getEditors()[0]!.focus());
  const undo = async (did: string, expected: string, text: string) => {
    await page.press('z', command);
    const now = await editorText(judge);
    if (now !== text) fail({ did, expected, actual: now, look });
  };
  await undo(
    '填入 980 元以后按一次撤销',
    '回到填入之前：金额 600，手工改的晚数 3 还在',
    json({ nights: 3 }),
  );
  await undo('再按一次撤销', '手工改的晚数也退回 2', json({}));

  await retype(judge, '"nights": 2', '"nights": 3');
  await judge.click('notice.prompt');
  const notice = await editorText(judge);
  // 改动列表跟着草稿走，草稿要停下来一会儿才同步
  await judge.expect(
    { did: '晚数改成 3，切到 notice.prompt', expected: '改动列表里有 nights', look },
    () => listItems(judge, '参数改动'),
    (items) => items.some((item) => item.includes('nights')),
    say,
  );
  await judge.click('撤回 nights');
  const other = await editorText(judge);
  if (other !== notice)
    fail({
      did: '正在看 notice.prompt，点「撤回 nights」',
      expected: '只改 parameters.json，notice.prompt 不变',
      actual: `notice.prompt 变成了「${other}」`,
      look,
    });
  await judge.click('parameters.json');
  await judge.expect(
    { did: '切回 parameters.json', expected: '晚数已经退回 2', look },
    () => editorText(judge),
    (text) => text === json({}),
  );

  const { promise, resolve } = Promise.withResolvers<void>();
  holds.set(judge, promise);
  await saveSynced(judge, '撤回 nights 以后停下来', '改动列表变空', (items) => items.length === 0);
  await judge.expect(
    {
      did: '点「保存」，服务端还没有回答',
      expected: '编辑区只读',
      look: judge.where(session, 'setReadOnly(readOnly) {'),
    },
    () =>
      page.run(() => {
        const { editor } = window.monaco!;
        return editor.getEditors()[0]!.getOption(editor.EditorOption.readOnly);
      }),
    Boolean,
    () => '还能编辑',
  );
  await judge.click('按制度填 650 元');
  await judge.expect(
    {
      did: '编辑区只读时，点「按制度填 650 元」',
      expected: '只读拦的是用户打字，程序照样写得进去',
      look,
    },
    () => editorText(judge),
    (text) => text === json({ nightlyLimitYuan: 650 }),
  );
  resolve();
});

requirement('服务端返回的字段错误标在对应的行，跟着文字移动，改过那一处才消失', async (judge) => {
  const { page } = judge;
  const look = judge.where(problemsFile, 'report');
  answers.set(judge, [
    { pointer: '/nights', message: '超过 5 晚要先提交行程审批' },
    { pointer: '/nightlyLimitYuan', message: '合计超过 3000 元' },
  ]);
  await page.goto(judge.url);
  await openEditor(judge);
  await retype(judge, '"nights": 2', '"nights": 8');
  await saveSynced(judge, '晚数改成 8 以后停下来', '改动列表里有 nights', (items) =>
    items.some((item) => item.includes('nights')),
  );
  const expectLines = (did: string, expected: string, hints: RegExp[]) =>
    judge.expect(
      { did, expected, look },
      async () => ({ items: await issues(judge), marked: await markers(judge) }),
      ({ items, marked }) =>
        items.length === hints.length &&
        marked.length === hints.length &&
        hints.every((hint) => items.some((item) => hint.test(item))),
      ({ items, marked }) => `问题列表：${say(items)}。波浪线 ${marked.length} 处`,
    );
  await expectLines(
    '晚数改成 8 后保存，服务端对 /nights 和 /nightlyLimitYuan 各返回一条错误',
    '金额那条标在第 5 行，晚数那条标在第 6 行',
    [/^第 5 行.*3000/, /^第 6 行.*5 晚/],
  );
  await retype(judge, '{\n', '{\n\n');
  await expectLines('在第 1 行后面插入一个空行', '两条错误各往下移一行', [
    /^第 6 行.*3000/,
    /^第 7 行.*5 晚/,
  ]);
  await retype(judge, '"nights": 8', '"nights": 80');
  await judge.expect(
    {
      did: '紧挨着 8 补一个 0，晚数变成 80，金额没有动',
      expected: '晚数那条服务端错误消失，金额那条还在第 6 行',
      look: judge.where('src/ui/editor/server-problems.ts', 'function trackServerProblems'),
    },
    () => issues(judge),
    (items) =>
      !items.some((item) => item.includes('5 晚')) &&
      items.some((item) => /^第 6 行.*3000/.test(item)),
    say,
  );
});

requirement('在编辑器里按 Tab 走到下一个控件，内容不变', async (judge) => {
  const { page } = judge;
  await page.goto(judge.url);
  await openEditor(judge);
  await page.run(() => window.monaco!.editor.getEditors()[0]!.focus());
  await page.press('Tab');
  const after = await page.run(() => ({
    inside: Boolean(document.activeElement?.closest('.monaco-editor')),
    name: document.activeElement?.textContent ?? '',
  }));
  const text = await editorText(judge);
  if (after.inside || text !== json({}))
    fail({
      did: '光标在编辑器里，按一次 Tab',
      expected: '焦点离开编辑器，内容不变',
      actual: `焦点${after.inside ? '还在编辑器里' : `到了「${after.name}」`}，内容${text === json({}) ? '没有变' : '多了缩进'}`,
      look: judge.where(session, 'const common'),
    });
});
