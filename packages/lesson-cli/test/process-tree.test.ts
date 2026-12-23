import { describe, expect, it } from 'vitest';
import { overLimit, processTree } from '../src/process-tree.ts';

const info = (pid: number, parent: number, name = 'grade', memory = 0) => ({
  pid,
  parent,
  name,
  memory,
});

describe('进程树', () => {
  it('找出全部后代，不包括别人的进程', () => {
    const all = [info(1, 0), info(5, 2), info(2, 1), info(9, 0), info(3, 1)];
    expect(processTree(1, all).map(({ pid }) => pid)).toEqual([1, 2, 3, 5]);
  });

  it('编译工具用得多不算练习的问题', () => {
    const tree = [info(1, 0), info(2, 1, 'rustc', 999), info(3, 1, 'grade', 999)];
    expect(overLimit(tree, 500)?.pid).toBe(3);
    expect(overLimit(tree.slice(0, 2), 500)).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32')('读得到本机进程占用的内存', () => {
    const [self] = processTree(process.pid);
    expect(self?.memory).toBeGreaterThan(10 * 1024 * 1024);
  });
});
