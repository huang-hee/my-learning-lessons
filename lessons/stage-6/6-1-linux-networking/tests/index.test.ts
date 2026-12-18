import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import type { Finding, Observation } from '../solution/src/index.ts';
import type * as Module from '../solution/src/index.ts';

const target =
  process.env['LESSON_TARGET'] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'solution');
const { diagnose } = (await import(join(target, 'src', 'index.ts'))) as typeof Module;

const endpoint = { address: '127.0.0.1', port: 49500 };
const policy = {
  libraryId: 'travel',
  documentId: 'expense-policy',
  version: 2,
  nightlyLimitCny: 650,
};
const ready: Observation = {
  processRunning: true,
  target: endpoint,
  listener: endpoint,
  dns: [endpoint.address],
  tcp: 'connected',
  http: { status: 200, body: policy },
};

function assertFinding(changes: Partial<Observation>, wanted: Finding, scene: string) {
  const describe = (value: unknown) =>
    inspect(value, { breakLength: Infinity, customInspect: false });
  const failure = (actual: string) =>
    new Error(`${scene}\n期望：${describe(wanted)}\n实际：${actual}`);

  let actual: unknown;
  try {
    actual = diagnose({ ...ready, ...changes });
  } catch (error) {
    const reason: unknown = error instanceof Error ? error.message : error;
    throw failure(`诊断时抛出了异常（${describe(reason)}）`);
  }
  if (!isDeepStrictEqual(actual, wanted)) {
    throw failure(describe(actual));
  }
}

test('进程已退出时先指出进程问题', () => {
  assertFinding(
    { processRunning: false, listener: null, dns: null },
    { status: 'blocked', layer: 'process' },
    '服务进程已退出，监听和 DNS 记录也缺失',
  );
});

test('进程仍在时核对监听的地址和端口', () => {
  const expected = { status: 'blocked', layer: 'listener' } as const;
  assertFinding({ listener: null }, expected, '进程存在，但没有 TCP 监听');
  assertFinding({ listener: { ...endpoint, port: 49501 } }, expected, '服务听在另一端口');
  assertFinding(
    { listener: { ...endpoint, address: '::1' } },
    expected,
    '服务只听在 IPv6 回环地址',
  );
});

test('域名不存在或解析结果没有目标地址时指出解析问题', () => {
  const expected = { status: 'blocked', layer: 'dns' } as const;
  assertFinding({ dns: 'nxdomain', tcp: null, http: null }, expected, '本地 DNS 返回 NXDOMAIN');
  assertFinding({ dns: [], tcp: 'refused' }, expected, 'DNS 没有返回 IPv4 地址');
  assertFinding(
    { dns: ['127.0.0.2'], tcp: 'refused' },
    expected,
    'DNS 地址不符合预期，优先于连接报错',
  );
  assertFinding(
    { dns: ['127.0.0.10'] },
    expected,
    'DNS 只返回了 127.0.0.10，应按完整地址匹配 127.0.0.1',
  );
});

test('TCP 被拒绝和连接超时都停在连接层', () => {
  const expected = { status: 'blocked', layer: 'tcp' } as const;
  assertFinding({ tcp: 'refused', http: null }, expected, '记录过监听，但复查 TCP 时被拒绝');
  assertFinding({ tcp: 'timeout', http: null }, expected, '建立连接超时，尚未发送 HTTP 请求');
});

test('缺少解析或连接观测时提示补采第一项证据', () => {
  assertFinding(
    { dns: null, tcp: 'refused' },
    { status: 'unobserved', layer: 'dns' },
    '只有连接报错，缺同一目标的解析结果',
  );
  assertFinding(
    { tcp: null },
    { status: 'unobserved', layer: 'tcp' },
    '解析已通过，尚未记录连接结果',
  );
});

test('TCP 已通时按 HTTP 观测区分错误状态和证据缺失', () => {
  const blocked = { status: 'blocked', layer: 'http' } as const;
  assertFinding(
    { http: { status: 503, body: policy } },
    blocked,
    '收到 503，正文恰好含有预期制度字段',
  );
  assertFinding({ http: { status: 404, body: {} } }, blocked, '请求打到了错误路径');
  assertFinding(
    { http: { status: 201, body: policy } },
    blocked,
    '收到 201，一次成功响应也要核对状态是否为 200',
  );
  assertFinding(
    { http: null },
    { status: 'unobserved', layer: 'http' },
    '已经建立 TCP 连接，但缺少 HTTP 结果',
  );
});

test('HTTP 200 时核对库、文档、版本和限额', () => {
  const expected = { status: 'blocked', layer: 'policy' } as const;
  for (const body of [
    { ...policy, libraryId: 'finance' },
    { ...policy, documentId: 'other' },
    { ...policy, version: 1 },
    { ...policy, nightlyLimitCny: 500 },
    { ...policy, version: '2' },
    { ...policy, nightlyLimitCny: '650' },
    'not-json',
    null,
  ]) {
    assertFinding(
      { http: { status: 200, body } },
      expected,
      '收到 200，但正文为 ' + JSON.stringify(body),
    );
  }
});

test('贯通各层并拿到指定制度版本后报告可用', () => {
  assertFinding({}, { status: 'ready' }, '从进程到业务正文均符合预期');
  assertFinding(
    { dns: ['127.0.0.2', endpoint.address] },
    { status: 'ready' },
    '域名有多个地址，预期地址排在最后，其余证据已通过',
  );
  assertFinding(
    { dns: [endpoint.address, '127.0.0.2'] },
    { status: 'ready' },
    '预期地址排在第一条，仍应继续检查 TCP 及后续证据',
  );
});
