import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_TOOLS,
  CORE_NODE_TYPES,
  toJsonSchema,
  validateNodeTypeEntry,
  validateToolEntry,
  validateValue,
} from '../src/index.ts';
import { portsOf } from './derive-plan.mjs';

/** 设计里九种类型各自的表：参数的一个合规写法、按它应有的出口、谁执行、默认超时、能不能重试 */
const EXPECTED = {
  'core/compose': { params: {}, ports: ['ok'], run: ['engine', undefined, false] },
  'core/wait': { params: { ms: 10 }, ports: ['ok'], run: ['engine', undefined, false] },
  'core/tool': {
    params: { tool: 'builtin/read_claim' },
    ports: ['ok'],
    run: ['executor', 30000, true],
  },
  'core/branch': {
    params: {
      cases: [
        { id: 'large', when: {} },
        { id: 'far', when: {} },
      ],
    },
    ports: ['large', 'far', 'else'],
    run: ['engine', undefined, false],
  },
  'core/foreach': {
    params: { concurrency: 4, onItemError: 'null' },
    ports: ['ok'],
    run: ['engine', 3600000, false],
  },
  'core/loop': {
    params: { maxIterations: 3, until: {}, vars: {} },
    ports: ['ok'],
    run: ['engine', 3600000, false],
  },
  'core/human': {
    params: { decisions: [{ id: 'approve', label: '同意' }], form: {} },
    ports: ['approve', 'timeout'],
    run: ['engine', 86400000, false],
  },
  'core/agent': {
    params: { agent: { name: 'claim-reviewer' } },
    ports: ['ok'],
    run: ['executor', 300000, true],
  },
  'core/subflow': {
    params: { workflow: { name: 'expense-precheck', version: 3 } },
    ports: ['ok'],
    run: ['engine', 3600000, false],
  },
};

test('目录里恰好是九种内置类型', () => {
  assert.deepEqual(
    CORE_NODE_TYPES.map(({ type }) => type),
    Object.keys(EXPECTED),
  );
});

for (const entry of CORE_NODE_TYPES) {
  const { params, ports, run } = EXPECTED[entry.type];

  test(`${entry.type}：条目合规，出口、执行方式和参数对得上`, () => {
    assert.deepEqual(validateNodeTypeEntry(entry), []);
    assert.deepEqual(portsOf(entry, { params }), ports);
    assert.deepEqual(portsOf(entry, { params, policy: { onError: 'route' } }), [...ports, 'error']);
    assert.deepEqual([entry.run.by, entry.run.timeoutMs, entry.run.retryable], run);
    assert.deepEqual(validateValue(entry.paramsSchema, params), []);
    // 表里列的参数一个不多一个不少
    assert.deepEqual(Object.keys(entry.paramsSchema.properties).sort(), Object.keys(params).sort());
  });

  test(`${entry.type}：结构化的位置在参数描述里都是 any`, () => {
    for (const path of Object.keys(entry.structured ?? {})) {
      let descriptor = entry.paramsSchema;
      for (const segment of path.split('.')) {
        descriptor = descriptor.properties[segment.replace('[]', '')];
        if (segment.endsWith('[]')) descriptor = descriptor.items;
      }
      assert.equal(descriptor.type, 'any', path);
    }
  });
}

test('内置工具的条目合规，名字都是 builtin/ 开头', () => {
  for (const tool of BUILTIN_TOOLS) {
    assert.deepEqual(validateToolEntry(tool), []);
    assert.match(tool.name, /^builtin\//);
    assert.equal(typeof toJsonSchema(tool.input), 'object');
  }
});
