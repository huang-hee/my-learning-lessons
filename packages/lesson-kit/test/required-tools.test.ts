import { describe, expect, it } from 'vitest';
import { localPostgres } from './services-helpers.ts';

// 服务测试在缺程序时跳过，方便没装数据库的机器运行。
// CI 设 CI_REQUIRE_TOOLS=1：找不到本机 PostgreSQL 就在这里失败，免得那些测试悄悄不跑。
// Redis 不在这里要求：CI 运行器上没有本机 Redis，用 Docker 起，由工作流的准备步骤确认
describe.runIf(process.env['CI_REQUIRE_TOOLS'] === '1')('CI 上测试要用的服务程序都在', () => {
  it('找得到本机安装的 PostgreSQL', () => {
    expect(localPostgres).toBeDefined();
  });
});
