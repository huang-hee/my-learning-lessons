import type { Config } from './config.ts';
import { openDatabase, type Database } from './db/database.ts';
import { EventBus } from './events/event-bus.ts';
import { RunEvents } from './events/run-events.ts';
import { ActiveRuns } from './runner/active-runs.ts';
import { Executor } from './runner/executor.ts';
import { sha256 } from './hash.ts';

/** 应用的全部依赖，在启动时组装一次，传给路由和执行器。 */
export interface App {
  config: Config;
  db: Database;
  bus: EventBus;
  events: RunEvents;
  activeRuns: ActiveRuns;
  executor: Executor;
  /** API Key 的 SHA-256；只在内存里保留哈希，鉴权时比较哈希。 */
  apiKeyHashes: ReadonlySet<string>;
  corsOrigins: ReadonlySet<string>;
}

export function createApp(config: Config): App {
  const db = openDatabase(config.dbPath);
  const bus = new EventBus();
  const events = new RunEvents(db, bus);
  const activeRuns = new ActiveRuns();
  const executor = new Executor({ config, db, events, activeRuns });
  return {
    config,
    db,
    bus,
    events,
    activeRuns,
    executor,
    apiKeyHashes: new Set(config.apiKeys.map(sha256)),
    corsOrigins: new Set(config.corsOrigins),
  };
}
