import { describe, expect, it } from 'vitest';
import type { Api } from '../src/harness/api.ts';
import { useTarget } from '../src/harness/fixtures.ts';
import { expectResponseStatus, expectStatus } from '../src/harness/status.ts';

const ALLOWED = 'https://allowed.example';
const ALSO_ALLOWED = 'https://also-allowed.example';
const DENIED = 'https://denied.example';

const fixture = useTarget({ env: { CORS_ORIGINS: `${ALLOWED}, ${ALSO_ALLOWED}` } });
const noCors = useTarget();

function corsHeaders(headers: Headers): string[] {
  return [...headers.keys()].filter((name) => name.startsWith('access-control-allow-'));
}

async function preflight(api: Api, origin: string): Promise<Response> {
  return api.fetch('/v1/runs', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers':
        'authorization, content-type, idempotency-key, last-event-id',
    },
  });
}

describe('第 8 步 跨域', () => {
  it('白名单内的来源：响应带 Access-Control-Allow-Origin（该来源）和 Vary: Origin', async () => {
    for (const origin of [ALLOWED, ALSO_ALLOWED]) {
      const response = await fixture().api.request('GET', '/v1/runs/run_missing', {
        headers: { Origin: origin },
      });
      expect(
        response.headers.get('access-control-allow-origin'),
        `CORS_ORIGINS 为「${ALLOWED}, ${ALSO_ALLOWED}」，每一项要去掉首尾空白后再比较`,
      ).toBe(origin);
      expect(response.headers.get('vary') ?? '').toMatch(/\bOrigin\b/i);
    }
  });

  it('白名单内的来源：鉴权失败的响应也带放行头，浏览器才能读到 401', async () => {
    const response = await fixture()
      .api.as(null)
      .request('GET', '/v1/runs/run_missing', {
        headers: { Origin: ALLOWED },
      });
    expectStatus(response, 401);
    expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
  });

  it('白名单内的来源的预检请求不需要密钥，返回 204 和允许的方法、请求头', async () => {
    const response = await preflight(fixture().api, ALLOWED);
    await expectResponseStatus(response, 204);
    expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
    const methods = (response.headers.get('access-control-allow-methods') ?? '').toUpperCase();
    for (const method of ['GET', 'POST', 'OPTIONS']) expect(methods).toContain(method);
    const allowed = (response.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    for (const header of ['authorization', 'content-type', 'idempotency-key', 'last-event-id']) {
      expect(allowed).toContain(header);
    }
  });

  it('白名单外的来源：普通请求和预检请求都不返回任何放行头', async () => {
    const response = await fixture().api.request('GET', '/v1/runs/run_missing', {
      headers: { Origin: DENIED },
    });
    expect(corsHeaders(response.headers)).toEqual([]);
    const pre = await preflight(fixture().api, DENIED);
    expect(corsHeaders(pre.headers)).toEqual([]);
  });

  it('CORS_ORIGINS 为空时不放行任何来源', async () => {
    const response = await noCors().api.request('GET', '/v1/runs/run_missing', {
      headers: { Origin: ALLOWED },
    });
    expect(corsHeaders(response.headers)).toEqual([]);
    const pre = await preflight(noCors().api, ALLOWED);
    expect(corsHeaders(pre.headers)).toEqual([]);
  });
});
