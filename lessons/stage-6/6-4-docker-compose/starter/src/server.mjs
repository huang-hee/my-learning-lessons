import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { relay } from './relay.mjs';

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function send(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

const nightlyLimits = new Map([
  ['1', 500],
  ['2', 650],
]);

/**
 * @param {string} path
 * @param {import('node:http').ServerResponse} response
 * @param {string} version
 * @param {boolean} ready
 */
function serveCatalog(path, response, version, ready) {
  if (!ready) return send(response, 503, { reason: 'catalog_initializing' });
  const perNightCny = nightlyLimits.get(version);
  if (perNightCny === undefined) return send(response, 503, { reason: 'policy_version_missing' });
  if (path === '/readyz') return send(response, 200, { ready: true });
  send(response, 200, {
    library: 'travel',
    documentId: 'expense-policy',
    version: Number(version),
    perNightCny,
    needsHumanReview: true,
  });
}

/**
 * @param {string} role
 * @param {Record<string, string | undefined>} env
 */
export function createService(role, env = process.env) {
  const readyAt = Date.now() + Number(env.CATALOG_INIT_MS ?? 0);
  return createServer((request, response) => {
    const path = request.url;
    if (path === '/livez') return send(response, 200, { live: true });
    if (path !== '/readyz' && path !== '/policy') {
      return send(response, 404, { reason: 'route_not_found' });
    }
    const upstream = role === 'gateway' ? env.BACKEND_URL : env.CATALOG_URL;
    if (role !== 'catalog') return void relay(upstream, path, response, send);
    serveCatalog(path, response, env.POLICY_VERSION ?? '2', Date.now() >= readyAt);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const role = process.argv[2];
  if (role !== 'gateway' && role !== 'backend' && role !== 'catalog')
    throw new Error('缺少服务角色');
  const server = createService(role);
  server.listen(Number(process.env.PORT ?? 8080), '0.0.0.0', () => {
    const address = server.address();
    if (address && typeof address === 'object') {
      console.log(`${role} listening on ${address.port}`);
    }
  });
}
