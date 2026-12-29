import assert from 'node:assert/strict';
import test from 'node:test';
import { containerOf, formatNodePath, iterationPath, parseNodePath } from '../src/index.ts';

test('解析和拼接互逆', () => {
  assert.deepEqual(parseNodePath('batch[17]/check'), [{ id: 'batch', index: 17 }, { id: 'check' }]);
  for (const path of ['read', 'batch[0]/check', 'a[1]/b[20]/c_3', 'batch[3]']) {
    assert.equal(formatNodePath(parseNodePath(path)), path);
  }
  assert.equal(iterationPath('a[1]/b', 2, 'c'), 'a[1]/b[2]/c');
});

test('不合规的路径返回 undefined', () => {
  const invalid = [
    '',
    '/',
    'Read',
    'a//b',
    'a/',
    'a[01]',
    'a[-1]',
    'a[]',
    'a[1',
    'a[1]b',
    '1a',
    'a'.repeat(33),
  ];
  for (const path of invalid) assert.equal(parseNodePath(path), undefined, path);
});

test('找到节点所在的容器和轮次', () => {
  assert.equal(containerOf('read'), undefined);
  assert.deepEqual(containerOf('batch[17]/check'), { container: 'batch', index: 17 });
  assert.deepEqual(containerOf('a[1]/b[2]/c'), { container: 'a[1]/b', index: 2 });
});
