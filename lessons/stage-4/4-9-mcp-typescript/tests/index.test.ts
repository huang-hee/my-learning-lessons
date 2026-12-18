import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { formatFailure } from '@mll/lesson-kit/types';
import { afterEach, test } from 'vitest';
import type * as LessonClient from '../solution/src/client.ts';
import type * as LessonIndex from '../solution/src/index.ts';
import type * as LessonRegistry from '../solution/src/registry.ts';

const target = process.env.LESSON_TARGET ?? join(import.meta.dirname, '..', 'solution');
const { connectToolClient, listAllTools } = (await import(
  join(target, 'src/client.ts')
)) as typeof LessonClient;
const { withToolRegistry } = (await import(join(target, 'src/index.ts'))) as typeof LessonIndex;
const { ToolRegistry } = (await import(join(target, 'src/registry.ts'))) as typeof LessonRegistry;

const transports: StdioClientTransport[] = [];
const requestOptions = { timeout: 5000 };
const entry = join(target, 'src/server-entry.ts');

function localTransport(directory: 'travel' | 'benefits', onclose?: () => void) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, directory],
    stderr: 'inherit',
  });
  if (onclose !== undefined) transport.onclose = onclose;
  transports.push(transport);
  return transport;
}

async function rawClient(directory: 'travel' | 'benefits') {
  const client = new Client({ name: 'mll-judge', version: '1.0.0' });
  const transport = localTransport(directory);
  const errors: Error[] = [];
  transport.onerror = (error) => errors.push(error);
  await client.connect(transport, requestOptions);
  return { client, errors };
}

// 让 SDK 和调用方能等待同一个子进程退出。
class JudgeTransport extends StdioClientTransport {
  #closing?: Promise<void>;

  override close(): Promise<void> {
    return (this.#closing ??= setImmediate().then(() => super.close()));
  }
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
    12_000,
  );
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string | undefined {
  const first: unknown = Array.isArray(result.content) ? result.content[0] : undefined;
  if (first && typeof first === 'object' && 'type' in first && first.type === 'text') {
    if ('text' in first && typeof first.text === 'string') return first.text;
  }
  return undefined;
}

function tool(name: string): Tool {
  return {
    name,
    description: '课堂固定样本',
    inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  };
}

async function outcome(run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    return error;
  }
}

const invalidLookupArgs = [
  { code: 'a17' },
  { code: ' A17 ' },
  { code: ' A17' },
  { code: 'A17 ' },
  { code: 17 },
  { code: ['A17'] },
  {},
];

function checkStdio(errors: readonly Error[]): void {
  check(
    errors.length === 0,
    'stdio 标准输出出现协议错误。请把服务的普通日志写到标准错误。',
    '标准输出只包含合法的 MCP 消息',
    json(errors.map(({ message }) => message)),
  );
}

verify(
  '从两个本地服务都能列出带参数说明的 lookup 工具',
  '检查 server.ts 是否注册了工具，以及 server-entry.ts 是否通过 stdio 接入。',
  '两个服务都声明 tools 并列出 lookup',
  async () => {
    for (const source of ['travel', 'benefits'] as const) {
      const { client, errors } = await rawClient(source);
      const { tools } = await client.listTools(undefined, requestOptions);
      await client.close();
      checkStdio(errors);
      const found = tools.find(({ name }) => name === 'lookup');
      check(
        client.getServerCapabilities()?.tools !== undefined && found?.description,
        `检查 ${source} 服务的注册名称、说明和编号参数。`,
        '公布 lookup、其用途和输入结构',
        json({ capabilities: client.getServerCapabilities(), tools }),
      );
      const validate = new AjvJsonSchemaValidator().getValidator(found.inputSchema);
      const cases = [
        { args: { code: 'A17' }, valid: true },
        { args: { code: 'Z99' }, valid: true },
        ...[...invalidLookupArgs, { code: 'AA17' }, { code: 'A1' }].map((args) => ({
          args,
          valid: false,
        })),
      ];
      for (const { args, valid } of cases) {
        const result = validate(args);
        check(
          result.valid === valid,
          `检查 ${source} 公布的 JSON Schema 对 ${json(args)} 的约束。`,
          valid ? '允许一位大写字母加两位数字的编号' : '拒绝缺失、类型错误或格式不符的编号',
          result.valid ? '通过校验' : result.errorMessage,
        );
      }
    }
  },
);

verify(
  'lookup 按本服务数据查询，非法编号或查不到时返回工具失败',
  '检查 lookup 的 Zod 格式和返回的 MCP 内容。',
  '有效编号返回标题，无效输入和缺失记录返回 isError',
  async () => {
    for (const [source, code, title] of [
      ['travel', 'C08', '市内交通报销'],
      ['benefits', 'B04', '学习津贴'],
    ] as const) {
      const { client, errors } = await rawClient(source);
      const lookup = (args: Record<string, unknown>) =>
        client.callTool({ name: 'lookup', arguments: args }, undefined, requestOptions);
      const result = await lookup({ code });
      check(
        result.isError !== true && textOf(result) === title,
        'lookup 应从当前服务的数据表查编号。',
        title,
        json(result),
      );
      for (const args of [{ code: 'Z99' }, ...invalidLookupArgs]) {
        const error = await lookup(args);
        check(
          error.isError === true && textOf(error),
          args.code === 'Z99'
            ? '编号格式正确但查不到记录时，应返回工具失败。'
            : `直接校验输入 ${json(args)}。编号格式恰好是一位大写字母加两位数字，带空白或类型不符时应拒绝。`,
          '工具回复包含 isError: true 和文本说明',
          json(error),
        );
      }
      await client.close();
      checkStdio(errors);
    }
  },
);

verify(
  '客户端握手后确认服务声明了 tools 能力',
  '检查 connectToolClient 是否等待握手并读取服务端能力。',
  '完成 initialize 和 initialized，只返回支持 tools 的客户端',
  async () => {
    for (const supportsTools of [true, false]) {
      const server = new Server(
        { name: 'mll-capabilities', version: '1.0.0' },
        { capabilities: supportsTools ? { tools: {} } : {} },
      );
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const methods: string[] = [];
      serverTransport.onmessage = (message) => {
        if ('method' in message) methods.push(message.method);
      };
      await server.connect(serverTransport);
      try {
        const connected = await outcome(() => connectToolClient(clientTransport));
        check(
          json(methods) === json(['initialize', 'notifications/initialized']),
          '用 SDK 的 connect 完成两段握手。',
          'initialize、notifications/initialized',
          json(methods),
        );
        check(
          supportsTools ? connected instanceof Client : connected instanceof Error,
          '服务未声明 tools 时，连接应该报错。',
          supportsTools ? '返回客户端' : '拒绝连接',
          connected,
        );
      } finally {
        await server.close();
      }
    }

    for (const mode of ['resources', 'bad-init'] as const) {
      const transport = new JudgeTransport({
        command: process.execPath,
        args: [join(import.meta.dirname, 'fixtures', 'failed-connection.ts'), mode],
        stderr: 'inherit',
      });
      let closed = false;
      transport.onclose = () => {
        closed = true;
      };
      transports.push(transport);
      const error = await outcome(() => connectToolClient(transport));
      check(
        error instanceof Error && closed,
        '连接未建立工具目录时，先等待已启动的进程关闭，再报告错误。',
        `${mode === 'resources' ? '缺少 tools' : '握手失败'}，错误返回时子进程已退出`,
        json({ closed, error: String(error) }),
      );
      if (mode === 'bad-init') {
        check(
          error instanceof McpError && error.code === Number(ErrorCode.InternalError),
          '握手失败时，清理连接后继续报告原来的握手错误。',
          '保留服务端的初始化错误',
          String(error),
        );
      }
    }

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
      '启动和关闭都失败时，等待关闭结束，再抛出原始启动错误。',
      '清理已结束，调用方收到启动时抛出的同一个错误',
      json({ closeSettled, error: String(error) }),
    );
  },
);

verify(
  '工具发现会原样传回游标、取齐各页并拦截重复游标',
  '检查 listAllTools 的翻页、累积和结束条件。',
  '取齐三页，并在发现重复游标时结束',
  async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = new Server(
      { name: 'mll-pages', version: '1.0.0' },
      { capabilities: { tools: {} } },
    );
    const cursors: (string | undefined)[] = [];
    server.setRequestHandler(ListToolsRequestSchema, ({ params }) => {
      const cursor = params?.cursor;
      cursors.push(cursor);
      if (cursor === undefined) return { tools: [tool('one')], nextCursor: '页/3+=' };
      if (cursor === '页/3+=') return { tools: [], nextCursor: '' };
      return { tools: [tool('two')] };
    });
    await server.connect(serverTransport);
    const client = new Client({ name: 'mll-judge', version: '1.0.0' });
    try {
      await client.connect(clientTransport, requestOptions);
      const names = (await listAllTools(client)).map(({ name }) => name);
      check(
        json(cursors) === json([undefined, '页/3+=', '']) && json(names) === json(['one', 'two']),
        '空页也可能有下一页。空字符串是有效的游标，需原样传回。',
        '请求三页，最后一次传空字符串，返回 one、two',
        json({ cursors, names }),
      );
    } finally {
      await client.close();
      await server.close();
    }
    let attempts = 0;
    const repeated = await outcome(() =>
      listAllTools({
        listTools: () => {
          if (++attempts > 3) throw new Error('判题中断：重复游标继续请求');
          return Promise.resolve({ tools: [], nextCursor: attempts === 2 ? 'second' : 'first' });
        },
      }),
    );
    check(
      attempts === 3 && repeated instanceof Error,
      '新游标和任何早先的游标重复时都应拒绝。',
      '第三页重复给出 first，报错且不请求第四页',
      `请求 ${attempts} 次，结果 ${String(repeated)}`,
    );
    for (const hasMore of [false, true]) {
      let pages = 0;
      const result = await outcome(() =>
        listAllTools({
          listTools: () => {
            pages++;
            if (pages > 50) throw new Error('判题中断：请求第 51 页');
            if (pages === 50 && !hasMore) return Promise.resolve({ tools: [tool('last')] });
            return Promise.resolve({ tools: [], nextCursor: String(pages) });
          },
        }),
      );
      check(
        pages === 50 &&
          (hasMore ? result instanceof Error : isDeepStrictEqual(result, [tool('last')])),
        '本课允许读取第 50 页，这一页还有下一页时应报错。',
        hasMore ? '第 50 页后拒绝继续请求' : '返回第 50 页包含的 last',
        json({ pages, result: result instanceof Error ? String(result) : result }),
      );
    }
  },
);

verify(
  '登记同名工具时为每个服务保留独立别名和参数说明',
  '检查 ToolRegistry.add 和 definitions 是否保留来源及工具参数。',
  '两份 lookup 同时存在，另一个名称能按清单动态加入',
  async () => {
    const registry = new ToolRegistry();
    const unused = { callTool: () => Promise.reject(new Error('该测试只列工具')) };
    const first = tool('lookup');
    const second = { ...tool('lookup'), description: '另一个服务的说明' };
    const specific = tool('policy.v1');
    registry.add('beta', unused, [first]);
    registry.add('alpha', unused, [second, specific]);
    const names = registry.definitions().sort((a, b) => a.name.localeCompare(b.name));
    const expected = [
      { ...second, name: 'alpha__lookup' },
      { ...specific, name: 'alpha__policy.v1' },
      { ...first, name: 'beta__lookup' },
    ];
    check(
      isDeepStrictEqual(names, expected) && first.name === 'lookup' && second.name === 'lookup',
      '保留原工具名与参数说明，给展示目录另设别名。',
      json(expected),
      json(names),
    );
    const duplicate = await outcome(async () => {
      await Promise.resolve();
      registry.add('beta', unused, [tool('new'), first]);
    });
    check(
      duplicate instanceof Error &&
        !registry.definitions().some(({ name }) => name === 'beta__new'),
      '遇到重复的别名时整次登记都应失败。',
      '拒绝覆盖并且没有留下部分新工具',
      json(registry.definitions().map(({ name }) => name)),
    );
  },
);

verify(
  '调用别名时把原始工具名和参数发给对应服务，并保留工具失败',
  '检查 ToolRegistry.call 是否按登记项选连接，并用原始工具名发请求。',
  '同一编号在两服务获得不同结果；查不到与未知别名可区分',
  async () => {
    const registry = new ToolRegistry();
    const requests: { id: string; name: string; arguments?: Record<string, unknown> }[] = [];
    for (const id of ['benefits', 'travel'] as const) {
      const { client } = await rawClient(id);
      const { tools } = await client.listTools(undefined, requestOptions);
      registry.add(
        id,
        {
          callTool: (params, schema, options) => {
            requests.push({ id, ...params });
            return client.callTool(params, schema, options ?? requestOptions);
          },
        },
        tools,
      );
    }
    const a = await registry.call('travel__lookup', { code: 'A17' });
    const b = await registry.call('benefits__lookup', { code: 'A17' });
    const missing = await registry.call('travel__lookup', { code: 'Z99' });
    const unknown = await outcome(() => registry.call('lookup', { code: 'A17' }));
    check(
      textOf(a) === '国内差旅报销' &&
        textOf(b) === '年度体检补贴' &&
        missing.isError === true &&
        unknown instanceof Error &&
        isDeepStrictEqual(requests, [
          { id: 'travel', name: 'lookup', arguments: { code: 'A17' } },
          { id: 'benefits', name: 'lookup', arguments: { code: 'A17' } },
          { id: 'travel', name: 'lookup', arguments: { code: 'Z99' } },
        ]),
      '转发时用真实工具名与原参数；未知别名应在本地拒绝。',
      '只向映射对应的服务发三次 lookup，保留服务返回的工具失败',
      json({ requests, a, b, missing, unknown: String(unknown) }),
    );
  },
);

verify(
  '按本次配置加载服务，并在使用完成后关闭连接',
  '检查 withToolRegistry 的加载范围和正常退出时的清理。',
  '只打开配置里的服务，回调结束前可用，回调结束后已关闭',
  async () => {
    for (const invalidId of ['first', 'travel_eu']) {
      let connects = 0;
      let ran = false;
      const connect = () => {
        connects++;
        return Promise.resolve({
          listTools: () => Promise.resolve({ tools: [] }),
          callTool: () => Promise.resolve({ content: [] }),
          close: () => Promise.resolve(),
        });
      };
      const rejected = await outcome(() =>
        withToolRegistry(
          [
            { id: 'first', connect },
            { id: invalidId, connect },
          ],
          () => {
            ran = true;
            return Promise.resolve();
          },
        ),
      );
      check(
        rejected instanceof Error && connects === 0 && !ran,
        `先检查整份配置中的${invalidId === 'first' ? '重复编号' : '非法编号'}。`,
        '先报错，不打开任何连接，也不执行回调',
        json({ connects, ran, result: String(rejected) }),
      );
    }

    let closed = false;
    let opened = 0;
    const result = await withToolRegistry(
      [
        {
          id: 'picked',
          connect: () => {
            opened++;
            return connectToolClient(
              localTransport('benefits', () => {
                closed = true;
              }),
            );
          },
        },
      ],
      async (registry) => {
        check(
          opened === 1 &&
            !closed &&
            json(registry.definitions().map(({ name }) => name)) === json(['picked__lookup']),
          '只加载传入的服务，回调执行时连接仍保持。',
          '已打开一次，目录仅有 picked__lookup',
          json({ opened, closed, definitions: registry.definitions() }),
        );
        return textOf(await registry.call('picked__lookup', { code: 'B04' }));
      },
    );
    check(
      closed && result === '学习津贴',
      '回调结束后要等客户端关闭再返回操作结果。',
      '子进程已退出，withToolRegistry 返回学习津贴',
      json({ opened, closed, result }),
    );
  },
);

verify(
  '连接、列工具或使用失败时关闭已打开的连接并保留原错',
  '在 withToolRegistry 里，取得连接后立刻纳入清理范围。',
  '失败时所有已取得客户端都被关闭，调用方收到引发失败的错误',
  async () => {
    for (const phase of ['open', 'list', 'run'] as const) {
      const failure = new Error(`判题注入 ${phase} 失败`);
      const closed: string[] = [];
      let used = false;
      const makeClient = (
        id: string,
      ): Awaited<ReturnType<LessonIndex.ServerSource['connect']>> => ({
        listTools: () =>
          phase === 'list' && id === 'second'
            ? Promise.reject(failure)
            : Promise.resolve({ tools: [tool('lookup')] }),
        callTool: () => Promise.resolve({ content: [] }),
        close: () => {
          closed.push(id);
          // 即使一个连接的关闭失败，也要尝试关闭其他连接。
          return id === 'first' ? Promise.reject(new Error('关闭时失败')) : Promise.resolve();
        },
      });
      const returned = await outcome(() =>
        withToolRegistry(
          [
            { id: 'first', connect: () => Promise.resolve(makeClient('first')) },
            {
              id: 'second',
              connect: () =>
                phase === 'open' ? Promise.reject(failure) : Promise.resolve(makeClient('second')),
            },
          ],
          () => {
            used = true;
            return Promise.reject(failure);
          },
        ),
      );
      const expectedClosed = phase === 'open' ? ['first'] : ['first', 'second'];
      check(
        returned === failure &&
          json(closed.sort()) === json(expectedClosed) &&
          used === (phase === 'run'),
        `检查 ${phase} 阶段失败时的清理顺序与错误传播。`,
        `关闭 ${expectedClosed.join('、')}，保留触发失败的原始错误`,
        json({ closed, used, error: String(returned) }),
      );
    }

    const closeErrors = [new Error('第一个连接关闭失败'), new Error('第二个连接关闭失败')];
    const closed: Error[] = [];
    const sources = closeErrors.map((error, index) => ({
      id: `service-${index}`,
      connect: () =>
        Promise.resolve({
          listTools: () => Promise.resolve({ tools: [] }),
          callTool: () => Promise.resolve({ content: [] }),
          close: async () => {
            await setImmediate();
            closed.push(error);
            throw error;
          },
        }),
    }));
    const returned = await outcome(() => withToolRegistry(sources, () => Promise.resolve('成功')));
    check(
      closed.length === closeErrors.length &&
        returned instanceof AggregateError &&
        returned.errors.length === closeErrors.length &&
        closeErrors.every((error) => returned.errors.includes(error)),
      '主操作成功但关闭失败时，等待每条连接关闭并汇总所有原始错误。',
      'AggregateError 包含两条连接各自的关闭错误',
      json({ closed: closed.map(String), result: String(returned) }),
    );
  },
);
