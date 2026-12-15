import { createApp, type App } from './app.ts';
import { ConfigError, loadConfig, type Config } from './config.ts';
import {
  acquireInstanceLock,
  InstanceLockError,
  SECOND_INSTANCE_EXAMPLE,
  type InstanceLock,
} from './db/instance-lock.ts';
import { createHttpServer } from './http/server.ts';
import { recoverUnfinishedRuns } from './runner/recovery.ts';

// region 启动
function readConfigOrExit(): Config {
  try {
    return loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

function lockOrExit(dbPath: string): InstanceLock {
  try {
    return acquireInstanceLock(dbPath);
  } catch (error) {
    if (!(error instanceof InstanceLockError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

/** 打不开数据文件时给出说明就退出，不让学习者看英文堆栈。 */
function createAppOrExit(config: Config): App {
  try {
    return createApp(config);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(
      `无法打开数据文件 ${config.dbPath}：${reason}。请确认 DB_PATH 指向一个文件（不是目录）、所在目录可写。`,
    );
    process.exit(1);
  }
}

const config = readConfigOrExit();
// 先独占数据文件再打开它：误用同一个数据文件的第二个实例，在碰到任何数据之前就退出
const lock = lockOrExit(config.dbPath);
const app = createAppOrExit(config);

const server = createHttpServer(app);
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `端口 ${config.port} 已被占用。另开一个实例时，换一个端口并指定另一个数据文件` +
        `（同一个数据文件同时只能有一个实例），如 ${SECOND_INSTANCE_EXAMPLE}`,
    );
    process.exit(1);
  }
  throw error;
});
server.listen(config.port, config.host, () => {
  // 监听成功之后才恢复：端口被占用、启动失败时不会去改任何任务。
  // 这个回调先于任何请求执行，恢复又是同步完成的，所以处理第一个请求时恢复已经结束
  const recovered = recoverUnfinishedRuns(app);
  if (recovered > 0) {
    console.log(`上次退出时有 ${recovered} 个任务未结束，已标记为 server_restarted`);
  }
  console.log(`Agent 服务已启动：http://${config.host}:${config.port}`);
});
// endregion 启动

// region 退出
/**
 * 收到 SIGTERM / SIGINT：停止接收新请求，断开所有连接（包括事件流），然后退出。
 * 未结束的任务不在这里改状态：执行中的状态只在内存里，下次启动时统一按 server_restarted 处理。
 */
function shutdown(signal: string) {
  console.log(`收到 ${signal}，正在退出`);
  server.close();
  server.closeAllConnections();
  // 让执行器停下，不再写入任何东西
  app.activeRuns.abortAll();
  app.db.close();
  lock.release();
  process.exit(0);
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
// endregion 退出
