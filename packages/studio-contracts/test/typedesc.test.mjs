import assert from 'node:assert/strict';
import test from 'node:test';
import { toJsonSchema, validateTypeDescriptor, validateValue } from '../src/index.ts';

const descriptor = {
  type: 'object',
  title: '明细',
  required: ['id', 'tags'],
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 3 },
    cents: { type: 'integer', minimum: 0, maximum: 100, default: 1 },
    tags: { type: 'array', items: { type: 'string', enum: ['急', '补'] } },
    extra: { type: 'any', description: '随便什么' },
  },
};

test('any 转成不带 type 的空 Schema，其余关键字留下，原来的描述不变', () => {
  const before = structuredClone(descriptor);
  const schema = toJsonSchema(descriptor);
  assert.deepEqual(schema.properties.extra, { description: '随便什么' });
  assert.deepEqual(schema.properties.cents, descriptor.properties.cents);
  assert.deepEqual(toJsonSchema({ type: 'any' }), {});
  assert.deepEqual(toJsonSchema({ type: 'array', items: { type: 'any' } }), {
    type: 'array',
    items: {},
  });
  assert.deepEqual(descriptor, before);
});

test('按类型描述校验值，各处不合规各报一条', () => {
  assert.deepEqual(validateValue(descriptor, { id: '😀😀😀', tags: [], extra: [1.5, null] }), []);
  // 没列出的属性可以出现
  assert.deepEqual(validateValue(descriptor, { id: 'a', tags: ['急'], other: 1 }), []);
  const issues = validateValue(descriptor, { id: '', cents: 30.5, tags: ['急', '慢'] });
  assert.deepEqual(issues.map(({ pointer }) => pointer).sort(), ['/cents', '/id', '/tags/1']);
  assert.deepEqual(validateValue(descriptor, {}), [
    { pointer: '', message: '缺少 id' },
    { pointer: '', message: '缺少 tags' },
  ]);
  assert.equal(validateValue({ type: 'integer' }, null).length, 1);
});

test('类型描述里只认列出的关键字和类型', () => {
  assert.deepEqual(validateTypeDescriptor(descriptor), []);
  const invalid = [
    { type: 'number' },
    { type: 'null' },
    { properties: {} },
    { type: 'string', pattern: '^a' },
    { type: 'string', enum: [] },
    { type: 'integer', minimum: 0.5 },
    { type: 'object', properties: { a: { type: 'string', format: 'date' } } },
    { type: 'any', default: { rate: 1.5 } },
    { type: 'string', title: null },
  ];
  for (const value of invalid) {
    assert.notDeepEqual(validateTypeDescriptor(value), [], JSON.stringify(value));
  }
});
