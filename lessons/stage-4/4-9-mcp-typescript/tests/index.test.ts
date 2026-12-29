import type { ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { setImmediate, setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Client, type CallToolResult, type Tool } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { environmentProblem } from '@mll/lesson-kit/ports';
import { formatFailure } from '@mll/lesson-kit/types';
import { afterEach, test } from 'vitest';
import type * as LessonClient from '../solution/src/client.ts';
import type * as LessonIndex from '../solution/src/index.ts';
import type * as LessonRegistry from '../solution/src/registry.ts';

const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '..', 'solution');
const { connectToolClient } = (await import(join(target, 'src/client.ts'))) as typeof LessonClient;
const { withToolRegistry } = (await import(join(target, 'src/index.ts'))) as typeof LessonIndex;
const { ToolRegistry, toolText } = (await import(
  join(target, 'src/registry.ts')
)) as typeof LessonRegistry;

type Directory = 'travel' | 'benefits';
type ToolClient = Awaited<ReturnType<LessonIndex.ServerSource['connect']>>;

const servicePath = join(import.meta.dirname, 'fixtures', 'service.ts');
const requestOptions = { timeout: 10_000 };
const transports: JudgeTransport[] = [];

/** 记下启动过的进程和它的标准输出，用来确认它有没有退出、有没有乱打印。 */
class JudgeTransport extends StdioClientTransport {
  started: number | null = null;
  #printed = '';

  override async start(): Promise<void> {
    await super.start();
    this.started = this.pid;
    // SDK 会悄悄跳过不是 JSON 的行，只能自己看原始输出；它没有公开子进程，从内部字段取
    const child = Reflect.get(this, '_process') as ChildProcess | undefined;
    if (!child?.stdout) {
      environmentProblem('判题读不到 MCP SDK 启动的子进程，多半是 SDK 换了版本，判题要跟着改');
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (this.#printed += chunk));
  }

  /** 标准输出里不是 MCP 消息的行。最后一段还没换行，不算。 */
  strayLines(): string[] {
    const lines = this.#printed.split('\n').slice(0, -1);
    return lines.filter((line) => line.trim() !== '' && !isMessage(line));
  }

  get running(): boolean {
    if (this.started === null) return false;
    try {
      process.kill(this.started, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** 进程收到关闭后要一点时间才退出。 */
  async exited(): Promise<boolean> {
    for (let i = 0; i < 100 && this.running; i++) await sleep(50);
    return !this.running;
  }
}

function isMessage(line: string): boolean {
  try {
    return (JSON.parse(line) as { jsonrpc?: unknown } | null)?.jsonrpc === '2.0';
  } catch {
    return false;
  }
}

/** 进程能正常退出，但关闭时抛出错误。 */
class FailingCloseTransport extends JudgeTransport {
  override async close(): Promise<void> {
    await super.close();
    throw new Error('关闭失败');
  }
}

function launch(...args: string[]): JudgeTransport {
  const transport = new JudgeTransport({ command: process.execPath, args });
  transports.push(transport);
  return transport;
}

const localTransport = (directory: Directory) =>
  launch(join(target, 'src/server-entry.ts'), directory);
const fixture = (kind: 'modern' | 'legacy' | 'resources' | 'exit') => launch(servicePath, kind);

async function rawClient(directory: Directory) {
  const transport = localTransport(directory);
  const client = new Client(
    { name: 'mll-judge', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' } },
  );
  await client.connect(transport, requestOptions);
  return { client, transport };
}

afterEach(async () => {
  await Promise.allSettled(transports.splice(0).map((transport) => transport.close()));
});

function check(
  condition: unknown,
  message: string,
  expected: string,
  actual: unknown,
): asserts condition {
  if (!condition) {
    throw new Error(
      formatFailure({ requirement: '', passed: false, message, expected, actual: String(actual) }),
    );
  }
}

function json(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

// SDK 或学习者代码抛错时，仍用一条中文提示说明本项该改哪里。
function verify(requirement: string, message: string, expected: string, run: () => Promise<void>) {
  test(
    requirement,
    async () => {
      try {
        await run();
      } catch (error) {
        const actual = error instanceof Error ? error.message : String(error);
        if (actual.includes('\n期望：') && actual.includes('\n实际：')) throw error;
        check(false, message, expected, actual);
      }
    },
    40_000,
  );
}

function firstText(result: CallToolResult): string | undefined {
  const first = result.content[0];
  return first?.type === 'text' ? first.text : undefined;
}

function tool(name: string, description = '判题用的工具'): Tool {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  };
}

async function outcome(run: () => unknown): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error;
  }
}

const invalidLookupArgs = [
  { code: 'a17' },
  { code: ' A17 ' },
  { code: 'AA17' },
  { code: 'A177' },
  { code: 17 },
  { code: ['A17'] },
  {},
];

function checkStdout(transport: JudgeTransport): void {
  const stray = transport.strayLines();
  check(
    stray.length === 0,
    '服务往标准输出打印了协议以外的内容。日志用 console.error 写到标准错误。',
    '标准输出每一行都是 MCP 消息',
    json(stray.slice(0, 3)),
  );
}

/**
 * 编号不合规，应当说成参数不对。用 SDK 检查参数时文字的开头固定；
 * 自己检查的，去掉编号以后要和「查不到」的说法不同。
 */
function saysInvalid(text: string, code: unknown, missing: string): boolean {
  if (text.startsWith('Input validation error')) return true;
  const plain = typeof code === 'string' ? text.replaceAll(code, '') : text;
  return plain !== missing.replaceAll('Z99', '');
}

verify(
  '从两个本地服务都能列出带参数说明的 lookup 工具',
  '检查 server.ts 有没有注册工具。',
  '两个服务都列出 lookup',
  async () => {
    for (const source of ['travel', 'benefits'] as const) {
      const { client, transport } = await rawClient(source);
      const { tools } = await client.listTools(undefined, requestOptions);
      checkStdout(transport);
      const found = tools.find(({ name }) => name === 'lookup');
      const code = found?.inputSchema.properties?.code as Record<string, unknown> | undefined;
      check(
        found?.description &&
          code?.type === 'string' &&
          found.inputSchema.required?.includes('code'),
        `检查 ${source} 服务里工具的名字、说明和 code 参数。`,
        '有 lookup，写了说明，code 是必填的字符串',
        json(tools),
      );
      await client.close();
    }
  },
);

verify(
  'lookup 按本服务数据查询，非法编号或查不到时返回工具失败',
  '检查 lookup 的参数格式和返回内容。',
  '有效编号返回标题，其余返回 isError',
  async () => {
    for (const [source, code, title] of [
      ['travel', 'C08', '市内交通报销'],
      ['benefits', 'B04', '学习津贴'],
    ] as const) {
      const { client, transport } = await rawClient(source);
      const lookup = (args: Record<string, unknown>) =>
        client.callTool({ name: 'lookup', arguments: args }, requestOptions);
      const result = await lookup({ code });
      check(
        result.isError !== true && firstText(result) === title,
        `${source} 应该从自己的数据表里查 ${code}。`,
        title,
        json(result),
      );
      const absent = await lookup({ code: 'Z99' });
      const missing = firstText(absent);
      check(
        absent.isError === true && missing,
        '编号格式正确但查不到时，要返回工具失败。',
        'isError 为 true，带一段文字',
        json(absent),
      );
      for (const args of invalidLookupArgs) {
        const failed = await lookup(args);
        const text = firstText(failed);
        check(
          failed.isError === true && text,
          `编号是一位大写字母加两位数字，${json(args)} 不合规，要拒绝。`,
          'isError 为 true，带一段文字',
          json(failed),
        );
        check(
          saysInvalid(text, args.code, missing),
          `${json(args)} 不合规，回答却和查不到时一样，模型不知道是编号写错了。用正则的话，首尾的 ^ 和 $ 不能少。`,
          '说明编号写错了，和查不到时用两种说法',
          text,
        );
      }
      checkStdout(transport);
      await client.close();
    }
  },
);

verify(
  '新版和旧版服务都能连上，优先用 2026-07-28',
  '检查 connectToolClient 创建 Client 时的 versionNegotiation。',
  '两种服务都返回能调用工具的客户端',
  async () => {
    for (const [kind, version] of [
      ['modern', '2026-07-28'],
      ['legacy', '2025-11-25'],
    ] as const) {
      const client = await connectToolClient(fixture(kind));
      check(
        client.getNegotiatedProtocolVersion() === version,
        kind === 'modern'
          ? '服务支持新版时要用新版，SDK 不设置就只走旧版握手。'
          : '服务只支持旧版时，要能退回旧版。',
        version,
        client.getNegotiatedProtocolVersion(),
      );
      const result = await client.callTool({ name: 'ping' }, requestOptions);
      check(
        firstText(result)?.startsWith('pong'),
        'connectToolClient 返回的客户端要能直接调用工具。',
        'pong',
        json(result),
      );
      await client.close();
    }
  },
);

verify(
  '服务没有工具或者连不上时，关闭连接并保留原错',
  '检查 connectToolClient 失败时的处理。',
  '服务进程退出，调用方收到失败的原因',
  async () => {
    const resources = new FailingCloseTransport({
      command: process.execPath,
      args: [servicePath, 'resources'],
    });
    transports.push(resources);
    const rejected = await outcome(() => connectToolClient(resources));
    check(
      rejected instanceof Error,
      '服务没有声明 tools 能力时要报错。',
      '抛出错误',
      '返回了客户端',
    );
    check(
      rejected.message !== '关闭失败',
      '关闭连接时又出了错，也不能盖住原来的原因。',
      '说明服务没有 tools 能力',
      rejected.message,
    );
    check(
      resources.started !== null,
      '要先用收到的 transport 连上服务，才知道它有没有 tools 能力。',
      '启动过服务进程',
      `没有启动过，直接报错：${rejected.message}`,
    );
    check(
      await resources.exited(),
      '报错之前要关闭已经打开的连接，不然服务进程会留在后台。',
      '服务进程已退出',
      `进程 ${resources.started} 还在运行`,
    );

    const crashed = await outcome(() => connectToolClient(fixture('exit')));
    check(crashed instanceof Error, '服务一启动就退出时要报错。', '抛出错误', json(crashed));

    const startError = new Error('连接启动失败');
    let closeSettled = false;
    const error = await outcome(() =>
      connectToolClient({
        start: () => Promise.reject(startError),
        send: () => Promise.resolve(),
        close: async () => {
          await setImmediate();
          closeSettled = true;
          throw new Error('关闭失败');
        },
      }),
    );
    check(
      closeSettled && error === startError,
      '启动和关闭都失败时，调用方要看到的是启动失败的原因。',
      '关闭过连接，抛出「连接启动失败」',
      json({ closeSettled, error: String(error) }),
    );
  },
);

const unused = { callTool: () => Promise.reject(new Error('这一条只看工具目录')) };

verify(
  '给模型的工具名都合规、不重复，带点号和过长的也一样',
  '检查 modelToolName 和 ToolRegistry.definitions。',
  '名字只有字母、数字、下划线和连字符，最长 64 个',
  async () => {
    const registry = new ToolRegistry();
    const long = 'export_report_'.repeat(8);
    const originals = ['lookup', 'policy.v1', 'policy_v1', 'policy/v1', `${long}a`, `${long}b`];
    const sent: string[] = [];
    registry.add(
      'travel-eu',
      {
        callTool: ({ name }) => {
          sent.push(name);
          return Promise.resolve({ content: [] });
        },
      },
      originals.map((name) => tool(name)),
    );
    registry.add('benefits', unused, [tool('lookup')]);
    const names = registry.definitions().map(({ function: { name } }) => name);
    check(
      names.length === 7 && names.every((name) => /^[A-Za-z0-9_-]{1,64}$/.test(name)),
      '模型接口不收点号、斜杠，也不收超过 64 个字符的名字。',
      '7 个合规的名字',
      json(names),
    );
    check(
      new Set(names).size === names.length,
      '换掉字符或截断之后，两个工具可能变成同一个名字。',
      '7 个互不相同的名字',
      json(names),
    );
    check(
      names.includes('travel-eu__lookup') && names.includes('benefits__lookup'),
      '本来就合规的名字写成「服务编号__工具名」，不用再改。',
      'travel-eu__lookup 和 benefits__lookup',
      json(names),
    );
    const reversed = new ToolRegistry();
    reversed.add('travel-eu', unused, originals.map((name) => tool(name)).reverse());
    const renamed = reversed.definitions().map(({ function: { name } }) => name);
    const changed = originals.flatMap((original, i) => {
      const [before, after] = [names[i], renamed[originals.length - 1 - i]];
      return before === after ? [] : [`${original}：${before} → ${after}`];
    });
    check(
      changed.length === 0,
      '同一个工具每次登记都要得到同一个名字，和登记的先后无关。用原名算出来的后缀才做得到。',
      '换个顺序再登记一次，名字都不变',
      changed.join('；'),
    );
    for (const name of names.slice(0, originals.length)) await registry.call(name, {});
    check(
      isDeepStrictEqual(sent, originals),
      '改过的名字只给模型看，发给服务的还是它公布的原名。',
      json(originals),
      json(sent),
    );
  },
);

verify(
  '登记时带上说明和参数，有重复就整批拒绝',
  '检查 ToolRegistry.add 和 definitions。',
  '每个工具都有说明和参数，重复时目录不变',
  async () => {
    const registry = new ToolRegistry();
    const [first, second] = [tool('lookup', '差旅的'), tool('lookup', '福利的')];
    registry.add('travel', unused, [first]);
    registry.add('benefits', unused, [second]);
    const expected = [
      { name: 'travel__lookup', description: '差旅的', parameters: first.inputSchema },
      { name: 'benefits__lookup', description: '福利的', parameters: second.inputSchema },
    ].map((item) => ({ type: 'function', function: item }));
    check(
      isDeepStrictEqual(registry.definitions(), expected),
      '两份同名工具都要在，说明和参数照服务公布的给模型。',
      json(expected),
      json(registry.definitions()),
    );
    const duplicate = await outcome(() =>
      registry.add('travel', unused, [tool('new'), tool('lookup', '后来的')]),
    );
    check(
      duplicate instanceof Error && isDeepStrictEqual(registry.definitions(), expected),
      '名字重复时要报错，这一批里别的工具也不能留下。',
      '抛出错误，目录和登记前一样',
      json(registry.definitions().map(({ function: { name } }) => name)),
    );
  },
);

verify(
  '调用时把原来的工具名和参数发给对应服务，并保留工具失败',
  '检查 ToolRegistry.call。',
  '同一个编号在两个服务查到不同结果',
  async () => {
    const registry = new ToolRegistry();
    const requests: unknown[] = [];
    for (const id of ['benefits', 'travel'] as const) {
      const { client } = await rawClient(id);
      const { tools } = await client.listTools(undefined, requestOptions);
      registry.add(
        id,
        {
          callTool: (params) => {
            requests.push({ id, name: params.name, arguments: params.arguments });
            return client.callTool(params, requestOptions);
          },
        },
        tools,
      );
    }
    const travel = await registry.call('travel__lookup', { code: 'A17' });
    const benefits = await registry.call('benefits__lookup', { code: 'A17' });
    const missing = await registry.call('travel__lookup', { code: 'Z99' });
    const unknown = await outcome(() => registry.call('lookup', { code: 'A17' }));
    check(
      isDeepStrictEqual(requests, [
        { id: 'travel', name: 'lookup', arguments: { code: 'A17' } },
        { id: 'benefits', name: 'lookup', arguments: { code: 'A17' } },
        { id: 'travel', name: 'lookup', arguments: { code: 'Z99' } },
      ]),
      '按登记时记下的连接和原名发请求。',
      '向 travel、benefits、travel 各发一次 lookup',
      json(requests),
    );
    check(
      firstText(travel) === '国内差旅报销' &&
        firstText(benefits) === '年度体检补贴' &&
        missing.isError === true,
      '服务返回什么就交回什么，工具失败也不改成抛错。',
      '两个不同的标题，和一个 isError 为 true 的结果',
      json({ travel, benefits, missing }),
    );
    check(
      unknown instanceof Error,
      '目录里没有的名字要报错，不能猜一个服务发出去。',
      '抛出错误',
      json(unknown),
    );
  },
);

verify(
  '工具结果转成文字时，多段文字、结构化结果和失败标记都留下',
  '检查 toolText。',
  '模型能看到每一段内容，也看得出失败',
  async () => {
    await Promise.resolve();
    const text = (value: string) => ({ type: 'text' as const, text: value });
    const several = toolText({ content: [text('第一段'), text('第二段')] });
    check(
      typeof several === 'string' && several.includes('第一段') && several.includes('第二段'),
      '结果可以有好几段文字，都要给模型。',
      '包含「第一段」和「第二段」',
      several,
    );
    const success = toolText({ content: [text('未找到制度编号')] });
    const failure = toolText({ content: [text('未找到制度编号')], isError: true });
    check(
      failure !== success && failure.includes('未找到制度编号') && !success.includes('失败'),
      'tool 消息里只有文字，失败要写进文字里。',
      '失败时和成功时的文字不一样，都带着原来的说明',
      json({ success, failure }),
    );
    const structured = toolText({ content: [], structuredContent: { total: 4200 } });
    check(
      structured.includes('total') && structured.includes('4200'),
      '有的工具只给 structuredContent，没有文字。',
      '包含 total 和 4200',
      structured,
    );
    const image = toolText({
      content: [{ type: 'image', data: 'aGVsbG8gd29ybGQ=', mimeType: 'image/png' }],
    });
    check(
      image.trim() !== '' && !image.includes('aGVsbG8'),
      '图片不能当文字塞给模型，但要说明有一段内容没有转。',
      '一句说明，不带图片数据',
      json(image),
    );
    const empty = toolText({ content: [] });
    check(empty.trim() !== '', '工具什么都没返回时，也要告诉模型。', '一句说明', json(empty));
  },
);

function fakeClient(overrides: Partial<ToolClient> = {}): ToolClient {
  return {
    listTools: () => Promise.resolve({ tools: [tool('lookup')] }),
    callTool: () => Promise.resolve({ content: [] }),
    close: () => Promise.resolve(),
    ...overrides,
  };
}

verify(
  '按本次配置加载服务，并在使用完成后关闭连接',
  '检查 withToolRegistry 加载了哪些服务，以及结束时的关闭。',
  '只打开配置里的服务，用完后已关闭',
  async () => {
    for (const invalidId of ['first', 'travel__eu', 'Travel']) {
      let connects = 0;
      const connect = () => {
        connects++;
        return Promise.resolve(fakeClient());
      };
      const rejected = await outcome(() =>
        withToolRegistry(
          [
            { id: 'first', connect },
            { id: invalidId, connect },
          ],
          () => Promise.resolve('跑了'),
        ),
      );
      check(
        rejected instanceof Error && connects === 0,
        `服务编号${invalidId === 'first' ? '重复' : `「${invalidId}」不合规`}时，一个服务都不要启动。`,
        '先报错，连接 0 次',
        json({ connects, result: String(rejected) }),
      );
    }

    const transport = localTransport('benefits');
    const result = await withToolRegistry(
      [{ id: 'picked', connect: () => connectToolClient(transport) }],
      async (registry) => {
        const names = registry.definitions().map(({ function: { name } }) => name);
        check(
          json(names) === json(['picked__lookup']) && transport.running,
          '目录里只有配置的服务，使用期间连接要开着。',
          'picked__lookup，服务进程在运行',
          json({ names, running: transport.running }),
        );
        return firstText(await registry.call('picked__lookup', { code: 'B04' }));
      },
    );
    check(
      result === '学习津贴' && (await transport.exited()),
      '用完以后要关闭连接，并把 run 的结果交回去。',
      '返回「学习津贴」，服务进程已退出',
      json({ result, running: transport.running }),
    );
  },
);

verify(
  '连接、列工具或使用失败时，关闭已打开的连接并保留原错',
  '取得连接后，马上记进要关闭的列表。',
  '打开过的连接都关闭，调用方收到原来的错误',
  async () => {
    for (const phase of ['open', 'list', 'run'] as const) {
      const failure = new Error(`判题注入 ${phase} 失败`);
      const closed: string[] = [];
      const client = (id: string) =>
        fakeClient({
          ...(phase === 'list' && id === 'second'
            ? { listTools: () => Promise.reject(failure) }
            : {}),
          close: () => {
            closed.push(id);
            // 一个连接关不掉，也要接着关别的
            return id === 'first' ? Promise.reject(new Error('关闭时失败')) : Promise.resolve();
          },
        });
      const returned = await outcome(() =>
        withToolRegistry(
          [
            { id: 'first', connect: () => Promise.resolve(client('first')) },
            {
              id: 'second',
              connect: () =>
                phase === 'open' ? Promise.reject(failure) : Promise.resolve(client('second')),
            },
          ],
          () => Promise.reject(failure),
        ),
      );
      const opened = phase === 'open' ? ['first'] : ['first', 'second'];
      const step = { open: '连接第二个服务', list: '第二个服务列工具', run: '使用目录' }[phase];
      check(
        json(closed.sort()) === json(opened),
        `${step}失败时，打开过的连接都要关闭，每个只关一次。`,
        `关闭 ${opened.join('、')}`,
        `关闭 ${closed.join('、') || '（没有）'}`,
      );
      check(
        returned === failure,
        `${step}失败时，关闭连接的错误不能盖住原来的错误。`,
        String(failure),
        String(returned),
      );
    }
  },
);
