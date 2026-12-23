import { describe, expect, it } from 'vitest';
import { wrongPortNote } from '../../lesson-kit/src/ports/index.ts';
import { environmentProblem, killedBySystem, stoppedForMemory } from '../src/environment.ts';

describe('environmentProblem', () => {
  it.each([
    ['Error: ENFILE: file table overflow, open', '打开的文件数到了系统上限'],
    ['java.io.IOException: Too many open files in system', '打开的文件数到了系统上限'],
    ['write /tmp/x: no space left on device', '磁盘满了'],
    ['There is insufficient memory for the Java Runtime Environment to continue.', '空闲内存不够'],
    ['java.net.SocketException: Too many open files', '同时打开的文件数到了上限'],
    ['listen EADDRINUSE: address already in use 127.0.0.1:8080', '端口被别的程序占着'],
    ['Web server failed to start. Port 8080 was already in use.', '端口被别的程序占着'],
  ])('%s', (line, note) => {
    const problem = environmentProblem(`前面的输出\n${line}\n后面的输出`);
    expect(problem).toContain(note);
    expect(problem?.split('\n')[1]).toBe(`原文：${line}`);
  });

  it('普通的失败不算；用例跑到了时，练习代码自己也能造成的不算', () => {
    expect(environmentProblem('expected: <3> but was: <4>')).toBeUndefined();
    const own = 'java.net.BindException: Address already in use';
    expect(environmentProblem(own, { systemWide: true })).toBeUndefined();
    expect(environmentProblem('Too many open files', { systemWide: true })).toBeUndefined();
    expect(environmentProblem('No space left on device', { systemWide: true })).toBeDefined();
  });

  it('服务没有用判题给的端口：是练习代码的问题，不算端口被占', () => {
    const output = `${wrongPortNote('服务', 50_123)}\nlisten EADDRINUSE: address already in use 127.0.0.1:8000`;
    expect(environmentProblem(output)).toBeUndefined();
    expect(environmentProblem(`${output}\nno space left on device`)).toContain('磁盘满了');
  });

  it('认出 Python 判题写下的内存说明', () => {
    const line = '判题进程用的内存太多，已强制结束，当时在 workspace/3.3/a.py 第 2 行：x';
    expect(stoppedForMemory(`collected 3 items\n${line}\n`)).toMatch(/第 2 行：x\n检查那里/);
    expect(stoppedForMemory('collected 3 items')).toBeUndefined();
  });

  it('认出被系统结束的进程', () => {
    expect(killedBySystem('(signal: 9, SIGKILL: kill)')).toBe(true);
    expect(killedBySystem('Process Exit Code: 137')).toBe(true);
    expect(killedBySystem('Process Exit Code: 1')).toBe(false);
  });
});
