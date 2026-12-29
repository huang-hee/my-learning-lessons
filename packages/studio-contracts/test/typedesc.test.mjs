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

test('整数的绝对值不超过 2^53−1，套在哪一层都查；描述里写得更窄的照描述', () => {
  const integer = { type: 'integer' };
  const nested = { type: 'object', properties: { list: { type: 'array', items: integer } } };
  const { MAX_SAFE_INTEGER: most } = Number;
  assert.deepEqual(validateValue(nested, { list: [most, -most, 0] }), []);
  assert.deepEqual(
    validateValue(nested, { list: [most + 1, 1, -most - 1, 1e300] }).map(({ pointer }) => pointer),
    ['/list/0', '/list/2', '/list/3'],
  );
  assert.equal(validateValue({ ...integer, minimum: 0 }, most + 1).length, 1);
  assert.equal(validateValue({ ...integer, minimum: 0 }, -1).length, 1);
  assert.deepEqual(validateValue({ type: 'any' }, { big: most + 1 }), []);
  assert.deepEqual(toJsonSchema(nested), nested);
});

test('any 和没列出的属性里不能有超出双精度范围的数', () => {
  const pointers = (text) =>
    validateValue(descriptor, JSON.parse(text)).map(({ pointer }) => pointer);
  assert.deepEqual(pointers('{ "id": "a", "tags": [], "extra": [1.5, 1e400] }'), ['/extra/1']);
  assert.deepEqual(pointers('{ "id": "a", "tags": [], "other": { "n": -1e400 } }'), ['/other/n']);
});

test('和对象原型上的成员同名的属性，只看值自己有没有写', () => {
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
    // 写成 { __proto__: … } 改的是原型，要从 JSON 读
    const object = (value) => JSON.parse(`{ "${name}": ${JSON.stringify(value)} }`);
    const optional = { type: 'object', properties: object({ type: 'string' }) };
    const required = { ...optional, required: [name] };
    assert.deepEqual(validateTypeDescriptor(required), []);
    assert.deepEqual(validateValue(optional, {}), [], name);
    assert.deepEqual(validateValue(required, {}), [{ pointer: '', message: `缺少 ${name}` }]);
    assert.deepEqual(validateValue(required, object('a')), [], name);
    assert.deepEqual(
      validateValue(optional, object(1)).map(({ pointer }) => pointer),
      [`/${name}`],
    );
  }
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
