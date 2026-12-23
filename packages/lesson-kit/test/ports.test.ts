import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  confirmOwner,
  diagnosePort,
  environmentProblem,
  freePort,
  PortTakenError,
  withFreePort,
} from '../src/ports/index.ts';

it('端口由自己启动的进程监听时通过，由别的进程监听时换端口', async () => {
  const mine = createServer();
  mine.listen(0, '127.0.0.1');
  await once(mine, 'listening');
  const { port } = mine.address() as AddressInfo;
  const child = spawn(
    process.execPath,
    [
      '-e',
      `const s = require('node:net').createServer(); s.listen(0, '127.0.0.1', () => console.log(s.address().port))`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  try {
    const [line] = (await once(child.stdout, 'data')) as [Buffer];
    const childPort = Number(line.toString());
    expect(() => confirmOwner(port, process.pid)).not.toThrow();
    // 子进程监听的也算自己的
    expect(() => confirmOwner(childPort, process.pid)).not.toThrow();
    expect(() => confirmOwner(childPort, child.pid!)).not.toThrow();
    if (process.platform !== 'win32') {
      expect(() => confirmOwner(port, child.pid!)).toThrow(PortTakenError);
    }
  } finally {
    child.kill();
    mine.close();
  }
});

it('服务说端口被占用：区分是给它的端口被占，还是它没有用给它的端口', async () => {
  const says = 'listen EADDRINUSE: address already in use 127.0.0.1:8000';
  const port = await freePort();
  expect(await diagnosePort(port, says)).toBe('unused');
  expect(await diagnosePort(port, '配置不对')).toBe('unrelated');
  const other = createServer().listen(port, '127.0.0.1');
  await once(other, 'listening');
  expect(await diagnosePort(port, says)).toBe('taken');
  other.close();
});

it('没有人监听时不当成被占用', async () => {
  const port = await freePort();
  expect(() => confirmOwner(port, process.pid)).not.toThrow();
});

it('端口被占时换一个再试；别的错误原样抛出', async () => {
  const ports: number[] = [];
  const result = await withFreePort(async (port) => {
    ports.push(port);
    if (ports.length < 3) throw new PortTakenError('被占用');
    return Promise.resolve('好了');
  });
  expect(result).toBe('好了');
  expect(ports).toHaveLength(3);
  await expect(withFreePort(() => Promise.reject(new Error('起不来')))).rejects.toThrow('起不来');
});

it('一直被占用时把说明写给判题命令', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mll-ports-'));
  const file = join(dir, 'environment');
  vi.stubEnv('MLL_JUDGE_ENVIRONMENT', file);
  try {
    await expect(
      withFreePort(() => Promise.reject(new PortTakenError('端口 1 被占用')), 2),
    ).rejects.toThrow('不是练习代码的问题');
    expect(readFileSync(file, 'utf8')).toBe('换了 2 次端口都被占用：端口 1 被占用');
    vi.stubEnv('MLL_JUDGE_ENVIRONMENT', '');
    expect(() => environmentProblem('说明')).toThrow('说明');
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
