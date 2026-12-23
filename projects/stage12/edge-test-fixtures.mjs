import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const host = '127.0.0.1';
const jwksPath = '/.well-known/jwks.json';
export const policyPath = '/internal/policy/check';
export const testAudience = 'stage12-workbench';

export function createProcessFixture(signal) {
  const running = new Set();

  function launch(command, args, configuration) {
    signal.throwIfAborted();
    const grouped = process.platform !== 'win32';
    const child = spawn(command, args, {
      detached: grouped,
      env: { ...process.env, ...configuration },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const capture = (chunk) => {
      output = (output + chunk).slice(-16384);
    };
    child.stdout.setEncoding('utf8').on('data', capture);
    child.stderr.setEncoding('utf8').on('data', capture);
    child.on('error', (error) => capture(error.message));
    const closed = once(child, 'close').catch((error) => [null, error.message]);
    const abort = () => kill('SIGTERM');

    function kill(name) {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (!grouped) {
        child.kill(name);
        return;
      }
      try {
        process.kill(-child.pid, name);
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }

    async function stop() {
      const deadline = new AbortController();
      kill('SIGTERM');
      try {
        await Promise.race([
          closed,
          delay(1500, undefined, { signal: deadline.signal }).then(() => kill('SIGKILL')),
        ]);
      } finally {
        deadline.abort();
      }
      await closed;
    }

    signal.addEventListener('abort', abort, { once: true });
    running.add(stop);
    void closed.then(() => {
      signal.removeEventListener('abort', abort);
      running.delete(stop);
    });

    return { child, closed, stop, output: () => output };
  }

  return {
    async build(crate, binary, targetDir) {
      const command = launch('cargo', [
        'build',
        '--locked',
        '--manifest-path',
        join(crate, 'Cargo.toml'),
        '--bin',
        binary,
        '--target-dir',
        targetDir,
      ]);
      const [code, reason] = await command.closed;
      if (code !== 0) {
        throw new Error(`cargo build ${binary}：${reason ?? code}\n${command.output()}`);
      }
      return join(targetDir, 'debug', binary + (process.platform === 'win32' ? '.exe' : ''));
    },
    async start(executable, environment) {
      const command = launch(executable, [], environment);
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      const address = await new Promise((resolve, reject) => {
        let stderr = '';
        const onData = (chunk) => {
          stderr += chunk;
          const match = /(http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d*)\r?\n/.exec(stderr);
          if (match) {
            cleanupReady();
            resolve(match[1]);
          }
        };
        const onAbort = () => {
          cleanupReady();
          reject(new Error(`等待 ${executable} 启动中断\n${command.output()}`));
        };
        function cleanupReady() {
          command.child.stderr.off('data', onData);
          deadline.removeEventListener('abort', onAbort);
        }
        command.child.stderr.on('data', onData);
        deadline.addEventListener('abort', onAbort, { once: true });
        void command.closed.then(([code, reason]) => {
          cleanupReady();
          reject(new Error(`${executable} 提前退出：${reason ?? code}\n${command.output()}`));
        });
      });
      const { child, closed, output, stop } = command;
      return { address, stop, output, closed, terminate: () => child.kill('SIGTERM') };
    },
    async close() {
      await Promise.all([...running].map((stop) => stop()));
    },
  };
}

/** 身份服务会同时发布、但 RS256 验签用不上的公钥。 */
export function unusableKeys(rsaKey) {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return [
    { ...publicKey.export({ format: 'jwk' }), kid: 'ec-key', alg: 'ES256', use: 'sig' },
    { ...rsaKey, kid: 'rsa-enc', alg: undefined, use: 'enc' },
    { kty: 'RSA', kid: 'rsa-broken' },
    { kty: 'OKP', crv: 'Ed25519', x: 'AA' },
  ];
}

export async function startMockServices(policyAddress) {
  const signingKeys = new Map();
  const state = {
    jwksRequests: 0,
    jwksAvailable: true,
    policyRequests: [],
    policyStalled: false,
    policyDelayMs: 0,
  };
  function publish(kid) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
    signingKeys.set(kid, privateKey);
    state.jwks = { keys: [jwk] };
  }
  publish('key-1');

  const server = createServer((request, response) => {
    void handle(request, response).catch(() => response.destroy());
  });
  const listening = once(server, 'listening');
  server.listen(0, host);
  await listening;
  const { port } = server.address();
  const issuer = `http://${host}:${port}`;
  const jwksUrl = issuer + jwksPath;

  async function handle(request, response) {
    if (request.method === 'GET' && request.url === '/.well-known/openid-configuration') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ issuer, jwks_uri: jwksUrl }));
      return;
    }
    if (request.method === 'GET' && request.url === jwksPath) {
      state.jwksRequests++;
      response.writeHead(state.jwksAvailable ? 200 : 503, { 'content-type': 'application/json' });
      response.end(JSON.stringify(state.jwksAvailable ? state.jwks : { error: 'unavailable' }));
      return;
    }
    if (request.method === 'POST' && request.url === policyPath) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const entry = {
        body: JSON.parse(body),
        hasAuthorization: 'authorization' in request.headers,
      };
      state.policyRequests.push(entry);
      if (state.policyStalled) return;
      if (state.policyDelayMs > 0) await delay(state.policyDelayMs);

      const upstream = await fetch(policyAddress + policyPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(3000),
      });
      const payload = await upstream.text();
      entry.response = { status: upstream.status, body: JSON.parse(payload) };
      response.writeHead(upstream.status, { 'content-type': 'application/json' });
      response.end(payload);
      return;
    }
    response.writeHead(404).end();
  }

  return {
    state,
    issuer,
    jwksUrl,
    policyUrl: issuer + policyPath,
    publish,
    /** headerKid 写进令牌头，默认就是签名用的密钥。 */
    token(claims = {}, kid = 'key-1', headerKid = kid) {
      const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const header = encode({ alg: 'RS256', typ: 'JWT', kid: headerKid });
      const payload = encode({
        sub: 'user-demo',
        tenant_id: 'tenant-demo',
        iss: issuer,
        aud: testAudience,
        exp: Math.floor(Date.now() / 1000) + 120,
        scope: 'runs:read',
        ...claims,
      });
      const signed = `${header}.${payload}`;
      const signature = sign('RSA-SHA256', Buffer.from(signed), signingKeys.get(kid));
      return `${signed}.${signature.toString('base64url')}`;
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}
