import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  requestMedia,
  responseMedia,
  validateJson,
} from '../../packages/contracts/test/openapi-support.mjs';
import { createProcessFixture } from './edge-test-fixtures.mjs';

const notesPath = '/desktop/notes';
const publicPath = '/v1' + notesPath;
const readScope = 'runs:read';
const fullScope = 'runs:read runs:write approvals:write';

function expectStatus({ status, body }, expected, code) {
  assert.equal(status, expected, JSON.stringify(body));
  if (code) assert.equal(body.error?.code, code);
  return body;
}

export function desktopNoteUrl({ workspaceId, eventId }) {
  return `${notesPath}?${new URLSearchParams({ workspaceId, eventId })}`;
}

async function dropCommittedResponse({ address, origin, signal, token, body, key, requestId }) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  let upstreamStatus;
  let upstreamFailure;
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const response = await fetch(address + publicPath, {
        method: 'POST',
        headers: {
          authorization: incoming.headers.authorization,
          origin: incoming.headers.origin,
          'content-type': incoming.headers['content-type'],
          'idempotency-key': incoming.headers['idempotency-key'],
          'x-request-id': incoming.headers['x-request-id'],
        },
        body: Buffer.concat(chunks),
        redirect: 'error',
        signal: deadline,
      });
      upstreamStatus = response.status;
      await response.arrayBuffer();
    } catch (error) {
      upstreamFailure = error;
    } finally {
      // 提交已经到达 Edge，客户端连接在收到响应前断开。
      outgoing.destroy();
    }
  });
  try {
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    await listening;
    await assert.rejects(
      fetch(`http://127.0.0.1:${server.address().port}${publicPath}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          origin,
          'content-type': 'application/json',
          'idempotency-key': key,
          'x-request-id': requestId,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: deadline,
      }),
      (error) => error.cause?.code === 'UND_ERR_SOCKET',
    );
    assert.ifError(upstreamFailure);
    assert.equal(upstreamStatus, 200);
    return upstreamStatus;
  } finally {
    if (server.listening) {
      await new Promise((resolveClose, rejectClose) => {
        server.close((error) => (error ? rejectClose(error) : resolveClose()));
        server.closeAllConnections();
      });
    }
  }
}

export async function checkDesktopSync({
  owner,
  receipt,
  request,
  workspaceIdFor,
  stack,
  origin,
  signal,
}) {
  const fixture = createProcessFixture(AbortSignal.any([signal, AbortSignal.timeout(180_000)]));
  const temp = await mkdtemp(join(tmpdir(), 'stage12-desktop-test-'));
  try {
    const binary = await fixture.build(
      join(import.meta.dirname, 'desktop'),
      'desktop-probe',
      resolve(process.env.CARGO_TARGET_DIR || join(import.meta.dirname, 'target', 'edge-http')),
    );
    const { workspaceId, claims, token } = owner;
    const scope = { workspaceId, eventId: receipt.eventId };
    const read = (as = token, target = scope) => request(desktopNoteUrl(target), { token: as });
    const bodyFor = ({ deviceId, pending }) => ({
      ...scope,
      deviceId,
      baseVersion: pending.baseVersion,
      text: pending.text,
    });
    const write = (body, key, as = token, requestId = randomUUID()) =>
      request(notesPath, {
        method: 'POST',
        token: as,
        body,
        headers: { ...(key && { 'idempotency-key': key }), 'x-request-id': requestId },
      });
    const probe = (file, kind, fields, target = scope) => {
      signal.throwIfAborted();
      const action = { ...target, kind, ...fields };
      const child = spawnSync(binary, [join(temp, file)], {
        input: JSON.stringify(action) + '\n',
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
      });
      assert.ifError(child.error);
      assert.equal(child.status, 0, child.stderr);
      const state = JSON.parse(child.stdout);
      assert.equal(state.workspaceId, target.workspaceId);
      assert.equal(state.eventId, target.eventId);
      return state;
    };
    const refresh = (file, note) =>
      probe(file, 'refresh', { version: note.version, text: note.text });
    const ack = (file, key, note) =>
      probe(file, 'ack', { key, version: note.version, text: note.text });
    const expectAudit = (note, expected) => {
      assert.deepEqual(
        note.audit.map(({ version, deviceId, requestId }) => ({ version, deviceId, requestId })),
        expected,
      );
      for (const entry of note.audit) assert.ok(Number.isFinite(Date.parse(entry.occurredAt)));
    };

    const primary = 'desktop-a.sqlite';
    const second = 'desktop-b.sqlite';
    const initial = expectStatus(await read(), 200);
    assert.equal(validateJson(responseMedia(publicPath, 'get', 200), initial), null);
    assert.deepEqual(initial, { ...scope, version: 0, text: '', canWrite: true, audit: [] });
    const local = probe(primary, 'read');
    assert.ok(local.deviceId);
    assert.equal(local.pending, null);
    assert.equal(local.conflict, null);
    const text = '已核对住宿回执，离线备注 📎';
    const queued = probe(primary, 'save', { text });
    assert.deepEqual(queued, {
      ...local,
      pending: { key: queued.pending?.key, baseVersion: 0, text },
    });
    assert.ok(queued.pending.key);
    assert.deepEqual(probe(primary, 'read'), queued);
    assert.deepEqual(expectStatus(await read(), 200), initial);
    const firstId = randomUUID();
    assert.equal(validateJson(requestMedia(publicPath, 'post'), bodyFor(queued)), null);
    const upstreamStatus = await dropCommittedResponse({
      address: stack.address,
      origin,
      signal,
      token,
      body: bodyFor(queued),
      key: queued.pending.key,
      requestId: firstId,
    });
    const first = expectStatus(await read(), 200);
    assert.equal(first.version, 1);
    assert.equal(first.text, text);
    expectAudit(first, [{ version: 1, deviceId: queued.deviceId, requestId: firstId }]);
    assert.deepEqual(refresh(primary, first), queued);
    const recovered = probe(primary, 'read');
    assert.deepEqual(recovered, queued);
    const replay = expectStatus(await write(bodyFor(recovered), recovered.pending.key), 200);
    assert.equal(validateJson(responseMedia(publicPath, 'post', 200), replay), null);
    assert.deepEqual(replay, first);
    assert.deepEqual(ack(primary, recovered.pending.key, replay), {
      ...recovered,
      version: 1,
      text,
      pending: null,
    });
    expectStatus(
      await write({ ...bodyFor(recovered), text: '不同的请求' }, recovered.pending.key),
      409,
      'idempotency_conflict',
    );

    const other = refresh(second, first);
    assert.notEqual(other.deviceId, local.deviceId);
    const changes = [primary, second].map((file, index) => ({
      file,
      requestId: randomUUID(),
      state: probe(file, 'save', { text: `设备 ${index + 1} 的核对补记` }),
    }));
    const results = await Promise.all(
      changes.map(async ({ requestId, state }) =>
        write(bodyFor(state), state.pending.key, token, requestId),
      ),
    );
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
    const winnerIndex = results.findIndex(({ status }) => status === 200);
    const winner = changes[winnerIndex];
    const loser = changes[1 - winnerIndex];
    expectStatus(results[1 - winnerIndex], 409, 'invalid_request');
    const current = expectStatus(await read(), 200);
    assert.equal(current.version, 2);
    assert.equal(current.text, winner.state.pending.text);
    assert.deepEqual(current, expectStatus(results[winnerIndex], 200));
    assert.deepEqual(current.audit.slice(0, 1), first.audit);
    expectAudit(current, [
      { version: 1, deviceId: queued.deviceId, requestId: firstId },
      { version: 2, deviceId: winner.state.deviceId, requestId: winner.requestId },
    ]);
    assert.equal(ack(winner.file, winner.state.pending.key, current).pending, null);
    assert.deepEqual(refresh(loser.file, current), loser.state);
    const conflict = probe(loser.file, 'conflict', {
      key: loser.state.pending.key,
      version: current.version,
      text: current.text,
    });
    assert.deepEqual(conflict, {
      ...loser.state,
      conflict: { version: current.version, text: current.text },
    });
    assert.deepEqual(probe(loser.file, 'read'), conflict);
    const combined = `${conflict.conflict.text}\n${conflict.pending.text}`;
    const merged = probe(loser.file, 'merge', { text: combined });
    assert.equal(merged.version, current.version);
    assert.equal(merged.text, current.text);
    assert.equal(merged.conflict, null);
    assert.equal(merged.pending.baseVersion, current.version);
    assert.equal(merged.pending.text, combined);
    assert.notEqual(merged.pending.key, loser.state.pending.key);
    assert.deepEqual(expectStatus(await read(), 200), current);
    const mergedId = randomUUID();
    const saved = expectStatus(
      await write(bodyFor(merged), merged.pending.key, token, mergedId),
      200,
    );
    assert.equal(saved.version, 3);
    assert.equal(saved.text, combined);
    assert.deepEqual(saved.audit.slice(0, 2), current.audit);
    expectAudit(saved, [
      ...current.audit.map(({ version, deviceId, requestId }) => ({
        version,
        deviceId,
        requestId,
      })),
      { version: 3, deviceId: merged.deviceId, requestId: mergedId },
    ]);
    const acknowledged = ack(loser.file, merged.pending.key, saved);
    assert.deepEqual(acknowledged, { ...merged, version: 3, text: combined, pending: null });

    const newBody = { ...bodyFor(merged), baseVersion: saved.version, text: '禁止写入' };
    const reader = stack.token({ ...claims, scope: readScope });
    const writeOnly = stack.token({ ...claims, scope: 'runs:write' });
    assert.deepEqual(expectStatus(await read(reader), 200), { ...saved, canWrite: false });
    expectStatus(await write(newBody, randomUUID(), reader), 403);
    expectStatus(await read(writeOnly), 403);
    expectStatus(await write(newBody, randomUUID(), writeOnly), 403);
    expectStatus(await request(desktopNoteUrl(scope), { token: '' }), 401);
    expectStatus(await write(newBody, undefined), 400);
    expectStatus(await write({ ...newBody, text: '   ' }, randomUUID()), 400);
    expectStatus(await write({ ...newBody, text: '📎'.repeat(501) }, randomUUID()), 400);
    expectStatus(await write({ ...newBody, extra: true }, randomUUID()), 400);
    const missingScope = { ...scope, eventId: randomUUID() };
    expectStatus(await read(token, missingScope), 404);
    expectStatus(await write({ ...newBody, ...missingScope }, randomUUID()), 404);
    for (const foreign of [
      { ...claims, sub: randomUUID() },
      { ...claims, tenant_id: randomUUID() },
    ]) {
      const outside = stack.token({ ...foreign, scope: fullScope });
      expectStatus(await read(outside), 404);
      expectStatus(await write(newBody, randomUUID(), outside), 404);
      const own = { ...scope, workspaceId: await workspaceIdFor(outside) };
      expectStatus(await read(outside, own), 404);
      expectStatus(await write({ ...newBody, ...own }, randomUUID(), outside), 404);
    }

    await stack.restartBff();
    assert.deepEqual(expectStatus(await read(), 200), saved);
    assert.deepEqual(expectStatus(await write(bodyFor(queued), queued.pending.key), 200), first);
    assert.deepEqual(probe(loser.file, 'read'), acknowledged);
    assert.deepEqual(refresh(loser.file, first), acknowledged);
    assert.deepEqual(expectStatus(await read(), 200), saved);
    return {
      version: saved.version,
      audit: saved.audit,
      offlinePendingRecovered: true,
      droppedResponseStatus: upstreamStatus,
      replayVersion: replay.version,
      concurrentStatuses: results.map(({ status }) => status).sort(),
      merged: true,
      restartVerified: true,
    };
  } finally {
    await fixture.close();
    await rm(temp, { recursive: true, force: true });
  }
}
