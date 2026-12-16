// 60 行的最小依赖注入容器：按名字登记「怎么造」，用的时候按名字取，依赖的依赖由容器顺着造出来。
// 运行：node examples/container.ts
import { randomBytes } from 'node:crypto';
import { createMemorySessionRepository } from '../solution/src/repositories/memory.ts';
import type { SessionRepository } from '../solution/src/session-repository.ts';
import { createSessionService, type SessionService } from '../solution/src/session-service.ts';

// region container
/** 带类型的名字：resolve(token) 的返回值类型从 token 上推出来 */
export interface Token<T> {
  readonly name: string;
  readonly type?: T;
}
export const token = <T>(name: string): Token<T> => ({ name });

/** singleton 整个容器一份；request 每个请求作用域一份；transient 每次取都新造 */
type Lifetime = 'singleton' | 'request' | 'transient';
interface Provider {
  make: (container: Container) => unknown;
  lifetime: Lifetime;
}

export class Container {
  readonly #providers: Map<string, Provider>;
  readonly #root: Container | undefined;
  readonly #cache = new Map<string, unknown>();
  readonly #resolving: string[] = [];

  constructor(root?: Container) {
    this.#root = root;
    this.#providers = root === undefined ? new Map<string, Provider>() : root.#providers;
  }

  register<T>(key: Token<T>, make: (container: Container) => T, lifetime: Lifetime = 'singleton') {
    this.#providers.set(key.name, { make, lifetime });
    return this;
  }

  /** 每个请求一个子容器：request 的缓存在子容器里，singleton 仍交给根容器 */
  createScope(): Container {
    return new Container(this.#root ?? this);
  }
  // endregion container

  // region resolve
  resolve<T>(key: Token<T>): T {
    const provider = this.#providers.get(key.name);
    if (provider === undefined) throw new Error(`没有登记 ${key.name}`);
    if (provider.lifetime === 'singleton' && this.#root !== undefined) {
      return this.#root.resolve(key);
    }
    if (provider.lifetime !== 'transient' && this.#cache.has(key.name)) {
      return this.#cache.get(key.name) as T;
    }
    if (this.#resolving.includes(key.name)) {
      throw new Error(`循环依赖：${[...this.#resolving, key.name].join(' → ')}`);
    }
    this.#resolving.push(key.name);
    try {
      const value = provider.make(this) as T;
      if (provider.lifetime !== 'transient') this.#cache.set(key.name, value);
      return value;
    } finally {
      this.#resolving.pop();
    }
  }
}
// endregion resolve

// region register
const Repository = token<SessionRepository>('repository');
const Now = token<() => Date>('now');
const NewId = token<(prefix: 'ses' | 'msg') => string>('newId');
const Sessions = token<SessionService>('sessions');
const RequestId = token<string>('requestId');

const container = new Container()
  .register(Repository, () => createMemorySessionRepository())
  .register(Now, () => () => new Date())
  .register(NewId, () => (prefix) => `${prefix}_${randomBytes(6).toString('base64url')}`)
  .register(Sessions, (c) =>
    createSessionService({
      repository: c.resolve(Repository),
      now: c.resolve(Now),
      newId: c.resolve(NewId),
    }),
  )
  .register(RequestId, () => randomBytes(3).toString('hex'), 'request');
// endregion register

console.log('① 按名字取服务，它依赖的仓储、时钟、编号由容器顺着造出来');
const sessions = container.resolve(Sessions);
const created = await sessions.create('user_1', '容器造出来的服务');
console.log(`   创建了 ${created.id}「${created.title}」`);
console.log(`   再取一次是同一个对象（singleton）：${container.resolve(Sessions) === sessions}`);

console.log('② 作用域：每个请求一个子容器');
const first = container.createScope();
const second = container.createScope();
console.log(`   请求 A 取两次 requestId：${first.resolve(RequestId)}、${first.resolve(RequestId)}`);
console.log(`   请求 B 取到的：${second.resolve(RequestId)}`);
console.log(
  `   两个请求拿到的服务是同一个：${first.resolve(Sessions) === second.resolve(Sessions)}`,
);

console.log('③ 循环依赖在取的时候才发现');
const A = token<unknown>('a');
const B = token<unknown>('b');
container.register(A, (c) => c.resolve(B)).register(B, (c) => c.resolve(A));
try {
  container.resolve(A);
} catch (error) {
  console.log(`   ${(error as Error).message}`);
}
