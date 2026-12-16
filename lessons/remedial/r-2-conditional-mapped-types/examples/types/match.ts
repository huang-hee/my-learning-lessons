/* eslint-disable @typescript-eslint/no-unused-vars -- 这里的类型只为用 inspect.ts 查看 */
// 把三件事拼起来：on 的第一个参数能写什么，写了之后回调收到什么。
// 运行：node examples/inspect.ts examples/types/match.ts

import type { Match, Pattern } from '../../solution/src/bus.ts';
import type { AgentEvent } from '../../solution/src/events.ts';

// region compute
type Patterns = Pattern<AgentEvent>; // 看类型
type ByWildcard = Match<AgentEvent, 'tool.*'>; // 看类型
type ByName = Match<AgentEvent, 'run.failed'>; // 看类型
type ByUnion = Match<AgentEvent, 'tool.*' | 'run.failed'>; // 看类型
// endregion compute
