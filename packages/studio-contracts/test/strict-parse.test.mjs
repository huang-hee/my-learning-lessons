import assert from 'node:assert/strict';
import test from 'node:test';
import { strictParse, validateWorkflow } from '../src/index.ts';
import { readText } from './support.mjs';

const summary = (text) =>
  strictParse(text).issues?.map(({ reason, code, pointer, line, column }) => [
    reason,
    code,
    pointer,
    `${line}:${column}`,
  ]);

test('合规的 JSON 和 JSON.parse 的结果相同', () => {
  const texts = [
    readText('fixtures/workflow/valid/expense-precheck.json'),
    ' [1, -2, 0, true, false, null, "", {}, [], {"a": {"b": [[]]}}]\n',
    '"\\u4e0a\\ud83d\\ude00\\n\\"\\\\\\/\\b\\f\\r\\t😀"',
    '9007199254740991',
    '{"__proto__": 1, "constructor": 2, "": 3}',
  ];
  for (const text of texts) {
    assert.deepEqual(strictParse(text), { ok: true, value: JSON.parse(text) });
  }
});

test('重复的键、落单的代理项报 invalid_json，指到位置', () => {
  assert.deepEqual(summary('{\n  "a": 1,\n  "a": 2\n}'), [
    ['duplicate_key', 'invalid_json', '/a', '3:3'],
  ]);
  assert.deepEqual(summary('{"x": {"a/b": 1, "a\\u002fb": 2}}'), [
    ['duplicate_key', 'invalid_json', '/x/a~1b', '1:18'],
  ]);
  assert.deepEqual(summary('["😀", "\\ud800"]'), [['lone_surrogate', 'invalid_json', '/1', '1:7']]);
  assert.equal(strictParse('{"a": 1, "a": 1}').value, undefined);
});

test('数字不合规报 schema_violation，全部报出来，并给出值', () => {
  const text = '{"a": 1.0, "b": [1e2, -0, 9007199254740993, 30.5, 7]}';
  assert.deepEqual(summary(text), [
    ['not_integer', 'schema_violation', '/a', '1:7'],
    ['not_integer', 'schema_violation', '/b/0', '1:18'],
    ['negative_zero', 'schema_violation', '/b/1', '1:23'],
    ['unsafe_integer', 'schema_violation', '/b/2', '1:27'],
    ['not_integer', 'schema_violation', '/b/3', '1:45'],
  ]);
  assert.deepEqual(strictParse(text).value, JSON.parse(text));
});

test('JSON.parse 拒绝的文本都拒绝，恰好一个语法错误', () => {
  const texts = [
    '',
    '  ',
    '{',
    '{"a"}',
    '{"a": 1,}',
    '{a: 1}',
    '[1 2]',
    '[1,]',
    '01',
    '1.',
    '.5',
    '+1',
    '-',
    '1e',
    'tru',
    'nullx',
    '"a',
    '"\\x"',
    '"\\u12"',
    '"\n"',
    '1 2',
    '\ufeff{}',
    "'a'",
    '{"a": undefined}',
  ];
  for (const text of texts) {
    assert.throws(() => JSON.parse(text), SyntaxError, text);
    const { ok, issues } = strictParse(text);
    assert.equal(ok, false, JSON.stringify(text));
    assert.deepEqual(
      issues.map(({ reason }) => reason),
      ['syntax'],
      JSON.stringify(text),
    );
  }
});

test('对象和数组最多套 64 层，不管最里面是什么', () => {
  const arrays = (depth, inner = '') => '['.repeat(depth) + inner + ']'.repeat(depth);
  const objects = (depth, inner) => '{"a": '.repeat(depth) + inner + '}'.repeat(depth);
  for (const text of [arrays(64), arrays(64, '1, "a", null'), objects(64, 'true')]) {
    assert.equal(strictParse(text).ok, true, text);
  }
  // 前面 63 层是数组，第 64 层是对象
  assert.equal(strictParse(arrays(63, '{"a": 1}, {}')).ok, true);
  assert.deepEqual(summary(arrays(65)), [['syntax', 'invalid_json', '/0'.repeat(64), '1:65']]);
  assert.deepEqual(summary(objects(64, '{}')), [
    ['syntax', 'invalid_json', '/a'.repeat(64), `1:${64 * 6 + 1}`],
  ]);
  assert.equal(strictParse(arrays(65)).value, undefined);
});

test('套得太深时报错，不让栈溢出', () => {
  assert.deepEqual(
    strictParse('['.repeat(100_000)).issues.map(({ reason }) => reason),
    ['syntax'],
  );
});

test('数字的问题和 Schema 的问题能一次报全', () => {
  const parsed = strictParse(`{
    "schemaVersion": 1, "name": "Bad Name", "title": "名字和超时都不合规",
    "inputs": { "type": "object", "properties": {} },
    "nodes": [{ "id": "Check-A", "type": "core/wait", "typeVersion": 1,
                "params": { "ms": 10 }, "policy": { "timeoutMs": 30.5 } }],
    "edges": []
  }`);
  const pointers = [...parsed.issues, ...validateWorkflow(parsed.value)].map((i) => i.pointer);
  assert.deepEqual(
    new Set(pointers),
    new Set(['/name', '/nodes/0/id', '/nodes/0/policy/timeoutMs']),
  );
});
