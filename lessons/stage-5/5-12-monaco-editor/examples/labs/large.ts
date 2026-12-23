import { getJsonWorker, monaco } from '../../solution/src/ui/editor/monaco.ts';

type Options = monaco.editor.IStandaloneEditorConstructionOptions;

// #region light
/** 几 MB 的文件用这一组：去掉要反复扫描全文的附加功能 */
const light: Options = {
  minimap: { enabled: false },
  folding: false,
  stickyScroll: { enabled: false },
  bracketPairColorization: { enabled: false },
  guides: { indentation: false, bracketPairs: false },
  matchBrackets: 'never',
  occurrencesHighlight: 'off',
  selectionHighlight: false,
  wordBasedSuggestions: 'off',
  links: false,
};
// #endregion light

const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 记下超过 50 毫秒的任务：这段时间里页面不响应 */
function watchLongTasks() {
  let total = 0;
  const observer = new PerformanceObserver((list) => {
    for (const { duration } of list.getEntries()) total += duration;
  });
  observer.observe({ entryTypes: ['longtask'] });
  return () => {
    observer.disconnect();
    return `${Math.round(total)} ms`;
  };
}

async function measure(box: HTMLElement, text: string, language: string, options: Options) {
  const stop = watchLongTasks();
  const model = monaco.editor.createModel(text, language);
  const view = monaco.editor.create(box, { model, ...options });
  await frame();
  view.setPosition({ lineNumber: Math.min(1000, model.getLineCount()), column: 3 });
  const keys: number[] = [];
  for (let count = 0; count < 15; count++) {
    const start = performance.now();
    view.trigger('keyboard', 'type', { text: '1' });
    await frame();
    keys.push(performance.now() - start);
  }
  await wait(1500);
  view.dispose();
  model.dispose();
  const median = keys.toSorted((left, right) => left - right)[7]!;
  return `每次按键 ${Math.round(median)} ms\t卡住共 ${stop()}`;
}

async function measureParse(text: string) {
  const model = monaco.editor.createModel(text, 'json');
  const worker = await (await getJsonWorker())(model.uri);
  const stop = watchLongTasks();
  await worker.parseJSONDocument(model.uri.toString());
  await wait(200);
  model.dispose();
  return `取一次语法树\t卡住共 ${stop()}`;
}

export async function run(box: HTMLElement): Promise<string[]> {
  const orders = Array.from({ length: 40_000 }, (_, id) => ({
    id,
    city: '杭州',
    hotel: `酒店 ${id}`,
    nightlyYuan: 400 + (id % 300),
    nights: 2,
  }));
  const pretty = JSON.stringify(orders, null, 2);
  const oneLine = JSON.stringify(orders);
  const size = (text: string) => `${(new Blob([text]).size / 1e6).toFixed(1)} MB`;
  // 第一个编辑器还要初始化各种服务，先建一个，不计入结果
  await measure(box, '{}', 'json', {});
  return [
    `排好版 ${size(pretty)}，${pretty.split('\n').length} 行；压成一行 ${size(oneLine)}`,
    `排好版，默认选项\t${await measure(box, pretty, 'json', {})}`,
    `排好版，关掉附加功能\t${await measure(box, pretty, 'json', light)}`,
    `压成一行，默认选项\t${await measure(box, oneLine, 'json', {})}`,
    `压成一行，关掉附加功能\t${await measure(box, oneLine, 'json', light)}`,
    `压成一行，当成纯文本\t${await measure(box, oneLine, 'plaintext', light)}`,
    `排好版\t${await measureParse(pretty)}`,
  ];
}
