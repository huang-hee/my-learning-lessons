import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { canonicalize, hashOf } from '../src/index.ts';
import { readJson } from './support.mjs';

test('键按 UTF-16 码元升序，不留空白，字符串用最短转义', () => {
  assert.equal(
    canonicalize({ b: [1, { d: null, c: true }], a: '上海' }),
    '{"a":"上海","b":[1,{"c":true,"d":null}]}',
  );
  // U+FF5E 的码点比 😀 小，码元却比它的高代理大
  assert.equal(canonicalize({ '\uff5e': 1, '😀': 2, a: 3 }), '{"a":3,"😀":2,"\uff5e":1}');
  assert.equal(canonicalize({ 10: 1, 9: 2 }), '{"10":1,"9":2}');
  assert.equal(canonicalize('\u0000\b\n"\\/\u007f\u2028'), '"\\u0000\\b\\n\\"\\\\/\u007f\u2028"');
  assert.equal(canonicalize([]), '[]');
  assert.equal(canonicalize({ a: 1, b: undefined }), '{"a":1}');
});

test('键的书写顺序不影响哈希，值变了哈希就变', () => {
  assert.equal(hashOf({ a: 1, b: { c: 2, d: 3 } }), hashOf({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(hashOf({ a: 1 }), hashOf({ a: 2 }));
});

test('资产正文里不能有的值抛错', () => {
  const invalid = [
    1.5,
    -0,
    2 ** 53,
    Number.NaN,
    '\ud800',
    { '\udc00': 1 },
    [undefined],
    undefined,
    1n,
  ];
  for (const value of invalid) assert.throws(() => canonicalize(value), TypeError);
  assert.throws(() => canonicalize(new Array(1)), TypeError);
});

test('SHA-256 和 node:crypto 相同，包括分块边界上的长度', () => {
  const expected = (value) =>
    `sha256:${createHash('sha256').update(canonicalize(value), 'utf8').digest('hex')}`;
  for (let length = 0; length <= 200; length++) {
    const value = 'a'.repeat(length);
    assert.equal(hashOf(value), expected(value), `长度 ${length}`);
  }
  for (const value of [
    '上海😀'.repeat(5000),
    readJson('fixtures/plan/valid/expense-precheck.json'),
  ]) {
    assert.equal(hashOf(value), expected(value));
  }
});
