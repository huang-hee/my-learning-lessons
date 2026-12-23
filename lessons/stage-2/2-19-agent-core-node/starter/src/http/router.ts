import type { IncomingMessage, ServerResponse } from 'node:http';
import type { App } from '../app.ts';

export interface RequestContext {
  app: App;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  /** 路径参数，如 /v1/runs/:runId 里的 runId。 */
  params: Record<string, string>;
  /** 调用方身份：API Key 的哈希。 */
  owner: string;
}

export type Handler = (context: RequestContext) => Promise<void> | void;

interface Route {
  method: string;
  segments: string[];
  handler: Handler;
}

// region 路由
/**
 * 最小的路由表：按方法和路径段匹配，`:name` 段匹配任意一个非空的段并作为参数取出。
 * 空的段也算数：`/v1/runs/` 比 `/v1/runs` 多一段，是不存在的路径。
 */
export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): this {
    this.routes.push({ method, segments: pattern.split('/'), handler });
    return this;
  }

  match(
    method: string,
    path: string,
  ): { handler: Handler; params: Record<string, string> } | undefined {
    const segments = path.split('/');
    for (const route of this.routes) {
      if (route.method !== method || route.segments.length !== segments.length) continue;
      const params = matchSegments(route.segments, segments);
      if (params !== undefined) return { handler: route.handler, params };
    }
    return undefined;
  }
}
// endregion 路由

function matchSegments(pattern: string[], actual: string[]): Record<string, string> | undefined {
  const params: Record<string, string> = {};
  for (const [index, segment] of pattern.entries()) {
    const value = actual[index] ?? '';
    if (segment.startsWith(':')) {
      const decoded = safeDecode(value);
      if (decoded === undefined || decoded === '') return undefined;
      params[segment.slice(1)] = decoded;
    } else if (segment !== value) {
      return undefined;
    }
  }
  return params;
}

/** 路径里有不合法的百分号编码时当作不匹配，最终返回 404，而不是抛出异常变成 500。 */
function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
