/** 打开任务详情时知识库不可用：整页一起失败，还是坏一块、其余照用 */

// region sources
const load = {
  run: async () => Promise.resolve('等待确认'),
  timeline: async () => Promise.resolve('8 个事件'),
  source: async () => Promise.reject<string>(new Error('知识库 503')),
};
type Part = keyof typeof load;
// endregion sources

// region together
async function openTogether(): Promise<string> {
  try {
    const [run, timeline, source] = await Promise.all([load.run(), load.timeline(), load.source()]);
    return `${run}｜${timeline}｜${source}`;
  } catch (error) {
    return `整页报错：${(error as Error).message}`;
  }
}
// endregion together

// region apart
interface PartState {
  value: string;
  ok: boolean;
}

async function openApart(): Promise<Record<Part, PartState>> {
  const one = async (part: Part): Promise<PartState> => {
    try {
      return { value: await load[part](), ok: true };
    } catch (error) {
      return { value: (error as Error).message, ok: false };
    }
  };
  const [run, timeline, source] = await Promise.all([one('run'), one('timeline'), one('source')]);
  return { run, timeline, source };
}

/** 每个操作列出它离不开哪几块；缺一块就停用，并说清缺什么 */
const needs: Record<string, Part[]> = {
  看进度: ['run', 'timeline'],
  取消任务: ['run'],
  批准写入: ['run', 'timeline', 'source'],
};

function actionsOf(parts: Record<Part, PartState>): string[] {
  return Object.entries(needs).map(([action, required]) => {
    const missing = required.filter((part) => !parts[part].ok);
    return missing.length === 0
      ? `${action}：可用`
      : `${action}：停用（${missing.map((part) => parts[part].value).join('、')}）`;
  });
}
// endregion apart

console.log('一起等：', await openTogether());
console.log('分块等：');
for (const line of actionsOf(await openApart())) console.log(`  ${line}`);
