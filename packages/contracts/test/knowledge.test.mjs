import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openapi, requestMedia, responseMedia, validateJson } from './openapi-support.mjs';

const documents = '/v1/knowledge/documents';
const document = `${documents}/{sourceId}`;
const search = '/v1/knowledge/search';
const plans = '/v1/knowledge/plans';
const runs = '/v1/runs';

function examples(media) {
  if (media.example !== undefined) return [media.example];
  return Object.values(media.examples ?? {}).map(({ value }) => value);
}

test('所有知识操作和两种运行输入的公开示例均符合 Schema', () => {
  for (const [path, methods] of Object.entries(openapi.paths)) {
    if (!path.startsWith('/v1/knowledge/') && path !== runs) continue;
    for (const [method, operation] of Object.entries(methods)) {
      if (method !== 'get' && method !== 'post') continue;
      if (method === 'post') {
        const media = requestMedia(path, method);
        const requests = examples(media);
        assert.ok(requests.length > 0, `${method} ${path} 缺少请求示例`);
        for (const request of requests) assert.equal(validateJson(media, request), null);
      }
      if (path === runs) continue;
      const status = method === 'post' && path === documents ? 201 : 200;
      const media = responseMedia(path, method, status);
      const responses = examples(media);
      assert.ok(responses.length > 0, `${method} ${path} 缺少成功响应示例`);
      for (const response of responses) assert.equal(validateJson(media, response), null);
      for (const failure of [400, 401, 403, 404, 413, 429, 502, 503, 504]) {
        assert.ok(operation.responses[failure], `${method} ${path} 缺少 ${failure} 错误定义`);
      }
    }
  }
  const capacityError = responseMedia(documents, 'post', 422);
  assert.equal(validateJson(capacityError, capacityError.example), null);
});

test('检索和计划示例的引用与指定版本原文一致', () => {
  const { text, sourceId, title, version } = responseMedia(document, 'get', 200).example;
  const { citations, answerId } = responseMedia(search, 'post', 200).examples.answered.value;
  const { plan } = responseMedia(plans, 'post', 200).example;
  assert.equal(plan.answerId, answerId);
  assert.deepEqual(plan.citations, citations);
  for (const citation of citations) {
    assert.equal(citation.sourceId, sourceId);
    assert.equal(citation.title, title);
    assert.equal(citation.version, version);
    assert.equal(Array.from(text).slice(citation.start, citation.end).join(''), citation.quote);
  }
});

test('拒答没有回答 ID 或引用，已回答时两者都必填', () => {
  const media = responseMedia(search, 'post', 200);
  const answered = media.examples.answered.value;
  const refused = media.examples.refused.value;
  assert.ok(validateJson(media, { ...refused, answerId: answered.answerId }));
  assert.ok(validateJson(media, { ...refused, citations: answered.citations }));
  assert.ok(validateJson(media, { ...answered, citations: [] }));
  assert.ok(validateJson(media, { ...answered, answerId: null }));
});

test('创建运行的输入互斥，知识输入和计划预览禁止直接注入正文或引用', () => {
  const media = requestMedia(runs, 'post');
  const { text, knowledge } = media.examples;
  assert.ok(validateJson(media, { ...text.value, ...knowledge.value }));
  assert.ok(validateJson(media, { sessionId: text.value.sessionId }));
  assert.ok(validateJson(media, { ...text.value, input: '尝试 [[scenario:knowledge-note]]' }));
  assert.ok(
    validateJson(media, {
      ...knowledge.value,
      knowledge: { ...knowledge.value.knowledge, content: '伪造笔记' },
    }),
  );
  const preview = requestMedia(plans, 'post');
  assert.ok(validateJson(preview, { ...preview.example, citations: [] }));
});

test('标题和问题的长度按去掉首尾空白后的 Unicode 码点计算', () => {
  const preview = requestMedia(plans, 'post');
  const retrieval = requestMedia(search, 'post');
  assert.equal(
    validateJson(preview, { ...preview.example, title: `\u0085${'笔'.repeat(80)} ` }),
    null,
  );
  assert.ok(validateJson(preview, { ...preview.example, title: '笔'.repeat(81) }));
  assert.ok(validateJson(preview, { ...preview.example, title: ' \n\t' }));
  assert.equal(
    validateJson(retrieval, { ...retrieval.example, question: `\t${'🧳'.repeat(300)}\u001f` }),
    null,
  );
  assert.ok(validateJson(retrieval, { ...retrieval.example, question: '🧳'.repeat(301) }));
});
