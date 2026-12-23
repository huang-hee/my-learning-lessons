import { useEffect, useReducer, useRef } from 'react';

export type RequestKey = readonly (string | number)[];
export type Fetcher<T> = () => Promise<T>;

export interface RequestState<T> {
  data: T | undefined;
  error: unknown;
  fetching: boolean;
}

export interface RequestCacheOptions {
  staleTime?: number;
  keepTime?: number;
}

/** 一个键一个对象。去重靠保存正在进行的 Promise，过期靠保存「到什么时候为止算新」 */
class Resource {
  data: unknown;
  error: unknown = null;
  freshUntil = 0;
  running: Promise<unknown> | null = null;
  fetcher: Fetcher<unknown> | null = null;
  readonly users = new Set<() => void>();
  timer: ReturnType<typeof setTimeout> | undefined;
  readonly key: RequestKey;
  readonly #staleTime: number;

  constructor(key: RequestKey, staleTime: number) {
    this.key = key;
    this.#staleTime = staleTime;
  }

  load(force = false) {
    if (!this.fetcher || (!force && (this.running || Date.now() < this.freshUntil))) return;
    const running = this.fetcher();
    this.running = running;
    this.tell();
    running
      .then(
        (data) => {
          if (this.running !== running) return;
          this.data = data;
          this.error = null;
          this.freshUntil = Date.now() + this.#staleTime;
        },
        (error: unknown) => {
          if (this.running === running) this.error = error;
        },
      )
      .finally(() => {
        if (this.running !== running) return;
        this.running = null;
        this.tell();
      });
  }

  reset() {
    this.data = undefined;
    this.error = null;
    this.drop();
  }

  drop() {
    this.freshUntil = 0;
    this.running = null;
    this.tell();
  }

  tell() {
    for (const user of this.users) user();
  }
}

export function createRequestCache({
  staleTime = 0,
  keepTime = 300_000,
}: RequestCacheOptions = {}) {
  let resources: Resource[] = [];
  const same = (a: RequestKey, b: RequestKey) =>
    a.length === b.length && a.every((part, index) => part === b[index]);

  return {
    find(key: RequestKey): Resource {
      let found = resources.find((resource) => same(resource.key, key));
      if (!found) {
        found = new Resource(key, staleTime);
        resources.push(found);
      }
      return found;
    },
    use(resource: Resource, fetcher: Fetcher<unknown>, onChange: () => void) {
      clearTimeout(resource.timer);
      resource.fetcher = fetcher;
      resource.users.add(onChange);
      return () => {
        resource.users.delete(onChange);
        if (resource.users.size > 0) return;
        resource.timer = setTimeout(() => {
          resources = resources.filter((item) => item !== resource);
        }, keepTime);
      };
    },
    invalidate(prefix: RequestKey) {
      for (const resource of resources) {
        if (!same(resource.key.slice(0, prefix.length), prefix)) continue;
        if (resource.users.size > 0) resource.load(true);
        else resource.drop();
      }
    },
    clear() {
      for (const resource of resources) resource.reset();
      resources = resources.filter((resource) => resource.users.size > 0);
    },
  };
}

export type RequestCache = ReturnType<typeof createRequestCache>;

export function useRequest<T>(
  cache: RequestCache,
  key: RequestKey,
  fetcher: Fetcher<T>,
): RequestState<T> {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const latest = useRef(fetcher);
  useEffect(() => {
    latest.current = fetcher;
  });
  const resource = cache.find(key);
  useEffect(() => {
    const leave = cache.use(resource, () => latest.current(), refresh);
    resource.load();
    return leave;
  }, [cache, resource]);
  return {
    data: resource.data as T | undefined,
    error: resource.error,
    fetching: resource.running !== null,
  };
}
