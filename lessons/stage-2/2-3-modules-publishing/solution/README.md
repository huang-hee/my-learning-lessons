# @mll/retry

带退避的重试，课程 2.3 的练习包，不真的发布。

```ts
import { retry, RetryError, getStats } from '@mll/retry';
import { exponential } from '@mll/retry/backoff';

const answer = await retry(() => fetchAnswer(), { retries: 3, backoff: exponential({ baseMs: 200 }) });
```

`getStats()` 返回整个进程里重试的统计：不管从 `import` 还是 `require` 用这个包，都应当是同一份。
