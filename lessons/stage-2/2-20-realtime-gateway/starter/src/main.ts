// 入口：读配置、启动网关、处理退出信号。规格第 2 节。
import { ConfigError, loadConfig, type Config } from './config.ts';
import { createGateway } from './gateway.ts';
import { createLogger } from './logger.ts';

function readConfigOrExit(): Config {
  try {
    return loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const config = readConfigOrExit();
const log = createLogger();
const gateway = createGateway(config, log);

gateway.server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${config.port} 已被占用，换一个 PORT 再启动`);
    process.exit(1);
  }
  throw error;
});

gateway.server.listen(config.port, config.host, () => {
  log.info(
    {
      url: `http://${config.host}:${config.port}`,
      upstream: config.upstreamUrl,
      redis: config.redisUrl !== null,
    },
    '实时网关已启动',
  );
});

// region 退出
let exiting = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (exiting) return;
    exiting = true;
    log.info({ signal }, '开始退出');
    // 兜底：关闭流程卡住时也要退出。比关闭握手的时限多留 2 秒，正常退出时轮不到它
    setTimeout(() => {
      log.error('关闭流程没有按时完成，强制退出');
      process.exit(1);
    }, config.closeTimeoutMs + 2000).unref();
    gateway.close().then(
      () => process.exit(0),
      (error: unknown) => {
        log.error({ err: (error as Error).message }, '退出时出错');
        process.exit(1);
      },
    );
  });
}
// endregion 退出
