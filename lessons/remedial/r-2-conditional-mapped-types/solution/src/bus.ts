// 类型安全的事件总线：按事件名或「前缀.*」订阅，回调参数的类型由订阅的写法推断出来。

// region pattern
/** 事件名对应的通配写法：'tool.requested' → 'tool.*' */
type Wildcard<T extends string> = T extends `${infer Prefix}.${string}` ? `${Prefix}.*` : never;

/** on 能接受的写法：完整的事件名，或者「前缀.*」 */
export type Pattern<E extends { type: string }> = E['type'] | Wildcard<E['type']>;
// endregion pattern

// region match
/** 把事件联合改写成「事件名 → 事件」的对象，按名字查事件 */
type EventMap<E extends { type: string }> = { [Ev in E as Ev['type']]: Ev };

/** 一种写法能匹配到哪些事件：通配写法取同一前缀的全部事件，事件名直接查表 */
export type Match<E extends { type: string }, P> = P extends `${infer Prefix}.*`
  ? Extract<E, { type: `${Prefix}.${string}` }>
  : P extends keyof EventMap<E>
    ? EventMap<E>[P]
    : never;
// endregion match

// region bus-types
export type Handler<E> = (event: E) => void;
export type Unsubscribe = () => void;

export interface Bus<E extends { type: string }> {
  on<P extends Pattern<E>>(pattern: P, handler: Handler<Match<E, P>>): Unsubscribe;
  once<P extends Pattern<E>>(pattern: P, handler: Handler<Match<E, P>>): Unsubscribe;
  emit(event: E): void;
}
// endregion bus-types

// region matches
/** 'tool.*' 匹配 tool. 开头的事件名（不匹配 tools.listed）；其余写法要求完全相同 */
function matches(pattern: string, type: string): boolean {
  return pattern.endsWith('.*') ? type.startsWith(pattern.slice(0, -1)) : pattern === type;
}
// endregion matches

// region create-bus
export function createBus<E extends { type: string }>(): Bus<E> {
  const listeners = new Set<{ pattern: string; handler: Handler<E> }>();

  function on<P extends Pattern<E>>(pattern: P, handler: Handler<Match<E, P>>): Unsubscribe {
    // emit 只把匹配的事件交给 handler，这一点类型推不出来，在这里断言一次
    const listener = { pattern, handler: handler as Handler<E> };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function once<P extends Pattern<E>>(pattern: P, handler: Handler<Match<E, P>>): Unsubscribe {
    const off = on(pattern, (event) => {
      off();
      handler(event);
    });
    return off;
  }

  function emit(event: E): void {
    // 先复制一份：回调里取消订阅或新增订阅，不影响这一次分发
    for (const listener of [...listeners]) {
      if (matches(listener.pattern, event.type)) listener.handler(event);
    }
  }

  return { on, once, emit };
}
// endregion create-bus
