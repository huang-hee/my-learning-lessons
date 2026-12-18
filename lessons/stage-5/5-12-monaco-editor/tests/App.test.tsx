import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { json } from 'monaco-editor';
import { afterEach, test, vi } from 'vitest';
import type * as AppModule from '../solution/src/App.tsx';
import type { Loader } from '../solution/src/EditorHost.tsx';
import { fixture, type Marker } from './monaco-fixture.ts';

const actualEntry = fixture();
const jsonDefaults = {
  diagnosticsOptions: {} as json.DiagnosticsOptions,
  modeConfiguration: { diagnostics: true } as json.ModeConfiguration,
  setDiagnosticsOptions(options: json.DiagnosticsOptions) {
    this.diagnosticsOptions = options;
  },
  setModeConfiguration(options: json.ModeConfiguration) {
    this.modeConfiguration = options;
  },
};

// jsdom 只替换视图和 Worker 外壳。应用仍从默认入口加载并配置 Monaco。
let monacoLoaded = false;
vi.mock('monaco-editor', () => {
  monacoLoaded = true;
  return { ...actualEntry.monaco, json: { jsonDefaults } };
});
const { WorkerStub, jsonWorkerUrl, editorWorkerUrl } = vi.hoisted(() => ({
  WorkerStub: class {
    readonly scriptUrl: string;

    constructor(scriptUrl: string | URL) {
      this.scriptUrl = new URL(scriptUrl, document.baseURI).href;
    }
  },
  jsonWorkerUrl: '/workers/json.worker.js',
  editorWorkerUrl: '/workers/editor.worker.js',
}));
vi.mock('monaco-editor/language/json/json.worker?worker', () => ({
  default: class extends WorkerStub {
    constructor() {
      super(jsonWorkerUrl);
    }
  },
}));
vi.mock('monaco-editor/editor/editor.worker?worker', () => ({
  default: class extends WorkerStub {
    constructor() {
      super(editorWorkerUrl);
    }
  },
}));
vi.mock('monaco-editor/language/json/json.worker?worker&url', () => ({ default: jsonWorkerUrl }));
vi.mock('monaco-editor/editor/editor.worker?worker&url', () => ({ default: editorWorkerUrl }));

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { App } = (await import(join(target, 'src', 'App.tsx'))) as typeof AppModule;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = {
  kbId: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimitYuan: 600,
  nights: 2,
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const alertText = () =>
  screen
    .queryAllByRole('alert')
    .map((element) => element.textContent)
    .join(' ');
const savedText = () => screen.queryByLabelText('已保存参数')?.textContent ?? '';

function check(
  condition: unknown,
  action: string,
  expected: string,
  actual: string,
): asserts condition {
  if (!condition) {
    throw new Error(`发生了什么：${action}\n期望：${expected}\n实际：${actual}`);
  }
}

function checkParameters(text: string, expected: typeof saved, action: string) {
  let parameters: unknown;
  try {
    parameters = JSON.parse(text);
  } catch {
    // 保留实际文本，帮助定位没有保存旧值或写入半截 JSON 的情况。
  }
  check(
    isDeepStrictEqual(parameters, expected),
    action,
    `参数对象应是 ${JSON.stringify(expected)}`,
    text || '没有参数文本',
  );
}

test('保存前拒绝超出制度上限的草稿并保留旧值', () => {
  render(<App load={() => new Promise(() => {})} />);
  checkParameters(savedText(), saved, '打开工作台查看初始的差旅参数');
  click('编辑 JSON');
  click('填入 980 元');
  click('保存参数');
  const notice = alertText();
  check(
    /650|上限|范围|超出|超过|超标|过高/u.test(notice),
    '还没有诊断返回时保存 980 元',
    '保存入口直接校验最新草稿，并给出金额超限的提示',
    notice || '没有拒绝保存的提示',
  );
  click('关闭编辑区');
  checkParameters(savedText(), saved, '980 元保存失败后查看已保存参数');
});

test('合法草稿保存后成为新的已保存版本', () => {
  render(<App load={() => new Promise(() => {})} />);
  click('编辑 JSON');
  click('填入 650 元');
  click('保存参数');
  click('关闭编辑区');
  checkParameters(savedText(), { ...saved, nightlyLimitYuan: 650 }, '保存合法草稿后查看已保存参数');
});

test('首次打开才加载编辑器且关闭后丢弃迟到的结果', async () => {
  const fake = fixture();
  const pending = Promise.withResolvers<Awaited<ReturnType<Loader>>>();
  const load = vi.fn(() => pending.promise);
  const loadCount = () => load.mock.calls.length;
  render(<App load={load} />);
  check(loadCount() === 0, '只进入工作台', '还未调用编辑器加载函数', '已发起加载');
  click('编辑 JSON');
  check(loadCount() === 1, '首次打开编辑区', '发起一次加载', `发起了 ${loadCount()} 次加载`);
  click('关闭编辑区');
  await act(async () => {
    pending.resolve(fake);
    await pending.promise;
  });
  check(
    fake.views.length === 0 && fake.models.length === 0,
    '关闭之后加载才完成',
    '退出本次挂载后跳过视图和模型创建',
    `创建了 ${fake.views.length} 个视图和 ${fake.models.length} 个模型`,
  );
});

async function checkWorkerRoutes() {
  const environment = globalThis.MonacoEnvironment;
  const routes = [
    { label: 'json', name: 'JSON worker', url: jsonWorkerUrl },
    { label: 'editorWorkerService', name: '通用编辑器 worker', url: editorWorkerUrl },
  ];
  for (const route of routes) {
    const { label, name } = route;
    let worker: unknown;
    try {
      // Monaco 优先使用 getWorker，只有缺少它时才通过 URL 启动模块 worker。
      if (typeof environment?.getWorker === 'function') {
        worker = await environment.getWorker('workerMain.js', label);
      } else if (typeof environment?.getWorkerUrl === 'function') {
        const url = environment.getWorkerUrl('workerMain.js', label);
        worker = new Worker(url, { type: 'module' });
      }
    } catch {
      check(false, `启动 ${label} worker`, `加载 ${name}`, '创建 worker 失败');
    }
    const selected =
      worker instanceof WorkerStub
        ? routes.find(({ url }) => new URL(url, document.baseURI).href === worker.scriptUrl)
        : undefined;
    check(
      selected === route,
      `启动 ${label} worker`,
      `在 MonacoEnvironment 中为 ${label} 标签分配 ${name}`,
      selected ? `选择了 ${selected.name}` : '没有获得对应的 worker',
    );
  }
}

async function checkDefaultLoader() {
  vi.stubGlobal('MonacoEnvironment', undefined);
  vi.stubGlobal('Worker', WorkerStub);
  const { unmount } = render(<App />);
  check(
    !monacoLoaded,
    '进入工作台但尚未打开编辑区',
    '将 Monaco 的导入放到首次打开才执行的加载入口',
    '工作台已载入 Monaco',
  );
  await act(async () => {
    click('编辑 JSON');
    await vi.dynamicImportSettled();
  });
  const model = actualEntry.views.at(-1)?.getModel();
  check(
    model?.language === 'json',
    '不注入加载函数，直接打开 JSON 编辑区',
    '默认加载入口可载入 Monaco，并把 JSON 模型绑定到视图',
    alertText() || (model ? `绑定了 ${model.language} 模型` : '视图尚未绑定模型'),
  );

  await checkWorkerRoutes();

  // 直接运行 Monaco 内置 worker 的校验方法，镜像模型来自视图当前绑定的文本。
  const workerModule = 'monaco-editor/languages/features/json/jsonWorker.js';
  type Diagnostic = { severity?: number; range: { start: { line: number } }; message: string };
  const { JSONWorker } = (await import(workerModule)) as {
    JSONWorker: new (
      context: { getMirrorModels: () => (typeof model)[] },
      options: { languageId: string; languageSettings: json.DiagnosticsOptions },
    ) => { doValidation(uri: string): Promise<Diagnostic[]> };
  };
  const validator = new JSONWorker(
    { getMirrorModels: () => [model] },
    { languageId: 'json', languageSettings: jsonDefaults.diagnosticsOptions },
  );
  const validate = async () => {
    const errors = jsonDefaults.modeConfiguration.diagnostics
      ? await validator.doValidation(model.uri.toString())
      : [];
    const markers = errors
      .filter((error) => error.severity === 1)
      .map((error) => ({
        severity: 8,
        startLineNumber: error.range.start.line + 1,
        message: error.message,
      }));
    act(() => actualEntry.emitMarkers({ uri: model.uri, markers }));
    return markers;
  };

  click('填入 980 元');
  checkParameters(
    model.getValue(),
    { ...saved, nightlyLimitYuan: 980 },
    '使用工作台按钮把 980 元写入已经打开的编辑器',
  );
  const marks = await validate();
  const diagnosed = marks.find(
    (marker) => screen.queryAllByText((text) => text.includes(marker.message)).length > 0,
  );
  check(
    diagnosed,
    'JSON worker 校验含 980 元的当前草稿',
    '在工作台看到 JSON Schema 对该金额的错误，请检查诊断开关、Schema 匹配和 marker 订阅',
    marks.length ? `worker 返回了 ${marks.length} 项错误，工作台没有显示` : 'worker 没有返回错误',
  );
  click('填入 650 元');
  const remaining = await validate();
  check(
    remaining.length === 0 &&
      screen.queryAllByText((text) => text.includes(diagnosed.message)).length === 0,
    '把草稿金额改回 650 元',
    '合法草稿通过同一份 Schema，工作台旧错误随新诊断消失',
    remaining.length
      ? remaining.map((marker) => marker.message).join('；')
      : 'worker 已清空错误，工作台还显示旧诊断',
  );
  unmount();
}

test('JSON 编辑区同步草稿并只显示当前模型的错误诊断', async () => {
  const fake = fixture();
  const { unmount } = render(<App load={() => Promise.resolve(fake)} />);
  await act(() => click('编辑 JSON'));
  const view = fake.views.at(-1);
  const model = view?.getModel();
  check(
    view && model?.language === 'json',
    '打开 JSON 编辑区',
    '把 JSON 草稿模型绑定到视图，可在创建时绑定，也可之后调用 setModel',
    model ? `视图绑定了 ${model.language} 模型` : '视图没有绑定模型',
  );
  checkParameters(view.getValue(), saved, '查看编辑器实际绑定的草稿内容');

  const uri = model.uri;
  const foreign = fake.monaco.Uri.parse('inmemory://other/notes.json');
  const error: Marker = { severity: 8, startLineNumber: 2, message: '金额超限' };
  const warning: Marker = { severity: 4, startLineNumber: 3, message: '可选字段建议' };
  const foreignError: Marker = { severity: 8, startLineNumber: 1, message: '其他文件错误' };
  act(() => fake.emitMarkers({ uri: foreign, markers: [foreignError] }));
  check(
    !screen.queryByText(/其他文件错误/u),
    '另一份 JSON 模型先报告错误',
    '工作台诊断区保持不变',
    '显示了其他文件错误',
  );
  act(() =>
    fake.emitMarkers({ uri, markers: [error, warning] }, { uri: foreign, markers: [foreignError] }),
  );
  const currentError = screen.queryByText(/第\s*2\s*行.*金额超限/u);
  const unwanted = screen.queryAllByText(/可选字段建议|其他文件错误/u);
  check(
    currentError && unwanted.length === 0,
    '当前草稿和其他模型同时收到错误，当前草稿还收到警告',
    '只显示当前草稿第 2 行的金额错误，按 URI 读取诊断并过滤警告',
    [currentError?.textContent, ...unwanted.map((item) => item.textContent)]
      .filter(Boolean)
      .join('；') || '没有显示当前草稿第 2 行的错误',
  );
  click('编辑 JSON');
  check(
    screen.queryByText(/第\s*2\s*行.*金额超限/u),
    '重复点击当前编辑区按钮',
    '继续显示本次编辑的诊断',
    '诊断提示消失',
  );

  act(() => view.setValue(JSON.stringify({ ...saved, nightlyLimitYuan: '650' })));
  click('保存参数');
  const typeNotice = alertText();
  check(
    /整数|数字|数值|类型|字符串|格式/u.test(typeNotice),
    '手工输入字符串 "650" 后保存',
    '拒绝把字符串当成数字金额，并提示金额类型有误',
    typeNotice || '没有拒绝保存的提示',
  );
  click('关闭编辑区');
  checkParameters(savedText(), saved, '字符串金额保存失败后查看旧参数');
  await act(() => click('编辑 JSON'));
  const reopened = fake.views.at(-1);
  check(
    reopened && reopened.getModel(),
    '关闭后重新打开 JSON 编辑区',
    '重新绑定草稿模型',
    '视图没有绑定模型',
  );
  const incomplete = '{ "nights": ';
  act(() => reopened.setValue(incomplete));
  click('保存参数');
  const syntaxNotice = alertText();
  check(
    /语法|解析|括号|引号|格式|不完整|没写完/u.test(syntaxNotice),
    '手工输入半截 JSON 后保存',
    '拒绝语法不合法的草稿，并提示检查 JSON',
    syntaxNotice || '没有拒绝保存的提示',
  );
  click('关闭编辑区');
  checkParameters(savedText(), saved, '半截 JSON 保存失败后查看旧参数');
  await act(() => click('编辑 JSON'));
  check(
    fake.views.at(-1)?.getValue() === incomplete,
    '半截 JSON 保存失败后关闭再打开',
    '编辑区仍保留待修复的草稿',
    fake.views.at(-1)?.getValue() || '没有草稿文本',
  );
  unmount();
  await checkDefaultLoader();
});

test('关闭 JSON 编辑区时释放视图模型与订阅', async () => {
  const fake = fixture();
  const load = () => Promise.resolve(fake);
  render(<App load={load} />);
  await act(() => click('编辑 JSON'));
  const view = fake.views.at(-1);
  const model = view?.getModel();
  check(view && model, '打开 JSON 编辑区', '创建可供关闭时释放的视图和草稿模型', '缺少视图或模型');
  click('关闭编辑区');
  check(
    view.dispose.mock.calls.length === 1,
    '关闭 JSON 编辑区',
    '清理时释放本次创建的编辑视图',
    `视图释放了 ${view.dispose.mock.calls.length} 次`,
  );
  check(
    model.dispose.mock.calls.length === 1,
    '关闭 JSON 编辑区',
    '视图释放后也要释放草稿模型，检查挂载返回的 dispose',
    `草稿模型释放了 ${model.dispose.mock.calls.length} 次`,
  );
  check(
    model.listeners.size === 0 && fake.markerListeners.size === 0,
    '关闭 JSON 编辑区',
    '取消内容变化和 marker 变化两类订阅',
    `还剩 ${model.listeners.size} 个内容订阅和 ${fake.markerListeners.size} 个诊断订阅`,
  );
  await act(() => click('编辑 JSON'));
  const newModel = fake.views.at(-1)?.getModel();
  check(
    fake.views.length === 2 && newModel !== undefined && newModel !== null && model !== newModel,
    '再次打开 JSON 编辑区',
    '创建新的视图和草稿模型',
    `总共创建了 ${fake.views.length} 个视图，且${newModel === model ? '沿用旧模型' : newModel ? '绑定新模型' : '没有绑定模型'}`,
  );
  act(() =>
    fake.emitMarkers({
      uri: model.uri,
      markers: [{ severity: 8, startLineNumber: 2, message: '旧草稿诊断' }],
    }),
  );
  check(
    !screen.queryByText(/旧草稿诊断/u),
    '上一份草稿模型的 marker 更新晚到',
    '新草稿模型使用独立 URI，诊断区忽略旧草稿的错误',
    `新诊断区显示旧错误，两个 URI 分别是 ${model.uri.toString()} 和 ${newModel.uri.toString()}`,
  );
});

test('差异视图只读对比已保存和草稿且关闭时释放两个模型', async () => {
  const fake = fixture();
  render(<App load={() => Promise.resolve(fake)} />);
  click('编辑 JSON');
  click('填入 650 元');
  await act(() => click('比较改动'));
  const pair = fake.diff.models;
  check(
    pair,
    '有未保存改动时打开对比',
    '将已保存版和草稿分别绑定到对比视图的两侧',
    '还没有绑定对比模型',
  );
  checkParameters(pair.original.getValue(), saved, '检查对比的原侧，应取自已保存参数');
  checkParameters(
    pair.modified.getValue(),
    { ...saved, nightlyLimitYuan: 650 },
    '检查对比的修改侧，应取自当前草稿',
  );
  const options = fake.diff.options;
  check(
    options.readOnly === true && options.originalEditable !== true,
    '对比已保存参数和草稿',
    '对比的原侧和修改侧都只读',
    `原侧${options.originalEditable ? '可编辑' : '只读'}，修改侧${options.readOnly ? '只读' : '可编辑'}`,
  );
  click('关闭编辑区');
  check(
    fake.diff.dispose.mock.calls.length === 1,
    '关闭对比视图',
    '释放差异视图',
    `差异视图释放了 ${fake.diff.dispose.mock.calls.length} 次`,
  );
  check(
    pair.original.dispose.mock.calls.length === 1 && pair.modified.dispose.mock.calls.length === 1,
    '关闭对比视图',
    '在同一处清理中释放用于对比的两份模型',
    `原侧模型释放了 ${pair.original.dispose.mock.calls.length} 次，修改侧模型释放了 ${pair.modified.dispose.mock.calls.length} 次`,
  );
});
