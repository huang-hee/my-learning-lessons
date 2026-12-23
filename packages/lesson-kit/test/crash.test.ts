import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { CrashWatch, lastErrors, type ExitInfo } from '../src/crash/index.ts';

function start(script: string, current: () => string | undefined) {
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
  const exited = new Promise<ExitInfo>((resolve) =>
    child.once('close', (code, signal) => resolve({ code, signal })),
  );
  const watch = new CrashWatch({
    ...{ what: '服务', exited, current },
    ...{ stderr: () => stderr, output: () => stderr },
  });
  return { child, exited, watch };
}

const messageOf = (error: unknown) => (error as Error).message;

describe('被测的程序中途退出', () => {
  it('第一条说清退出码、正在判哪一条和最后的输出，后面的都是同一句', async () => {
    let current = '第 5 步 > 计算 1/0';
    const { watch } = start(
      "setTimeout(() => { throw new Error('连接池已经关闭') }, 50)",
      () => current,
    );
    const first = messageOf(await watch.throwIfExited(10_000).catch((error: unknown) => error));
    expect(first.split('\n').slice(0, 3)).toEqual([
      '你的服务在判题过程中退出了（退出码 1）',
      '退出时正在判：第 5 步 > 计算 1/0',
      '退出前最后的输出：',
    ]);
    expect(first).toContain('Error: 连接池已经关闭');
    expect(first).not.toContain('node:internal');
    // 同一条用例里再请求一次，说明不变
    expect(() => watch.check()).toThrow('退出时正在判');
    const rest = ['第 5 步 > 甲', '第 5 步 > 乙'].map((name) => {
      current = name;
      try {
        watch.check();
        return '';
      } catch (error) {
        return messageOf(error);
      }
    });
    expect(rest[0]).toMatch(/^你的服务在判题过程中退出了，这条没有判/);
    expect(rest[1]).toBe(rest[0]);
  });

  it('判题自己结束它的不算；还在运行时，请求失败是别的原因', async () => {
    const { child, exited, watch } = start('setInterval(() => {}, 1000)', () => '甲');
    await expect(watch.throwIfExited(50)).resolves.toBeUndefined();
    watch.expectExit();
    child.kill('SIGKILL');
    await exited;
    await expect(watch.throwIfExited()).resolves.toBeUndefined();
    expect(() => watch.check()).not.toThrow();
  });
});

describe('输出的最后一段', () => {
  it('调用栈很长时从出错的那一行开始留', () => {
    const stack = Array.from({ length: 30 }, (_, index) => `    at f${index} (a.ts:${index}:1)`);
    const shown = lastErrors(['启动完成', 'RangeError: 栈溢出', ...stack].join('\n')).split('\n');
    expect(shown).toHaveLength(8);
    expect(shown[0]).toBe('  RangeError: 栈溢出');
  });

  it('看不出哪一行是原因时留最后几行，太长的行截断', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `第 ${index} 行`);
    expect(lastErrors(lines.join('\n')).split('\n')).toHaveLength(8);
    expect(lastErrors('x'.repeat(500)).length).toBeLessThan(220);
    expect(lastErrors('\n\n')).toBe('');
  });
});
