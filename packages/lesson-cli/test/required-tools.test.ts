import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { Tool } from '../src/lesson-json.ts';
import { checkTool } from '../src/toolchain.ts';

// 其他测试在缺工具时跳过，方便只装了部分语言的机器运行，判断条件和这里相同。
// CI 设 CI_REQUIRE_TOOLS=1：少了哪个工具、版本不够，就在这里失败，免得那些测试悄悄不跑
describe.runIf(process.env['CI_REQUIRE_TOOLS'] === '1')('CI 上测试要用的工具都在', () => {
  it.each<Tool>(['go', 'java', 'maven'])('%s 已安装，版本够用', (tool) => {
    expect(checkTool(tool)).toMatchObject({ ok: true });
  });

  it('uv 找得到 Python 3.12 以上', () => {
    const result = spawnSync('uv', ['python', 'find', '--no-project', '--', '>=3.12'], {
      encoding: 'utf8',
    });
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
  });
});
