import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  openapi,
  requestMedia,
  resolveReference,
  responseMedia,
  validateJson,
} from './openapi-support.mjs';

const notes = '/v1/desktop/notes';

test('公开备注操作沿用 Bearer 鉴权并定义必填参数与完整响应', () => {
  assert.deepEqual(openapi.security, [{ bearerAuth: [] }]);
  const { get, post } = openapi.paths[notes];
  assert.equal(get.security, undefined);
  assert.equal(post.security, undefined);
  const query = get.parameters.map(resolveReference);
  assert.deepEqual(
    query.map(({ name }) => name),
    ['workspaceId', 'eventId'],
  );
  for (const param of query) {
    assert.equal(param.in, 'query');
    assert.equal(param.required, true);
    assert.equal(validateJson(param, 'id_1-2'), null);
    assert.ok(validateJson(param, 'parent/child'));
  }
  const [idempotencyKey] = post.parameters.map(resolveReference);
  assert.equal(idempotencyKey.name, 'Idempotency-Key');
  assert.equal(idempotencyKey.in, 'header');
  assert.equal(idempotencyKey.required, true);
  assert.ok(validateJson(idempotencyKey, ' '));
  for (const media of [
    requestMedia(notes, 'post'),
    responseMedia(notes, 'get', 200),
    responseMedia(notes, 'post', 200),
  ]) {
    assert.equal(validateJson(media, media.example), null);
  }
  for (const code of ['idempotency_conflict', 'invalid_request']) {
    assert.equal(
      validateJson(responseMedia(notes, 'post', 409), {
        error: { code, message: '写入冲突', requestId: 'req-note', retryable: false },
      }),
      null,
    );
  }
});

test('保存请求按整个原文计 Unicode 码点并拒绝无效版本、标识及额外字段', () => {
  const media = requestMedia(notes, 'post');
  const note = media.example;
  for (const text of [' 🧳\n', '🧳'.repeat(500), ` ${'🧳'.repeat(498)} `]) {
    assert.equal(validateJson(media, { ...note, text }), null);
  }
  assert.equal(validateJson(media, { ...note, baseVersion: Number.MAX_SAFE_INTEGER }), null);
  for (const patch of [
    { text: '' },
    { text: '\t \n\u00a0' },
    { text: ` ${'🧳'.repeat(500)}` },
    { text: '\ud800x' },
    { baseVersion: -1 },
    { baseVersion: 1.5 },
    { baseVersion: Number.MAX_SAFE_INTEGER + 1 },
    { deviceId: 'device 1' },
    { eventId: '' },
    { workspaceId: 'x'.repeat(129) },
    { ownerId: 'forged-owner' },
  ]) {
    assert.ok(validateJson(media, { ...note, ...patch }), JSON.stringify(patch));
  }
});

test('备注响应约束初始状态和已保存版本的审计字段', () => {
  const read = responseMedia(notes, 'get', 200);
  const saved = responseMedia(notes, 'post', 200);
  const initial = read.example;
  const note = saved.example;
  const [entry] = note.audit;
  const audit = Array.from({ length: 20 }, (_, index) => ({ ...entry, version: index + 2 }));
  assert.equal(validateJson(read, { ...initial, canWrite: false }), null);
  assert.equal(validateJson(read, { ...note, version: 21, audit }), null);
  assert.ok(validateJson(read, { ...initial, text: '初始应为空' }));
  assert.ok(validateJson(read, { ...initial, audit: [entry] }));
  assert.ok(validateJson(saved, { note }));
  assert.ok(validateJson(saved, { ...note, audit: [] }));
  assert.ok(validateJson(saved, { ...note, audit: [{ ...entry, version: 0 }] }));
  assert.ok(validateJson(saved, { ...note, audit: [{ ...entry, occurredAt: '2026-05-06' }] }));
  assert.ok(validateJson(saved, { ...note, version: 21, audit: [entry, ...audit] }));
});
