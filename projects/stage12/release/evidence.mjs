import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { SaxesParser } from 'saxes';
import { isId } from '../bff/src/request.ts';

const enterpriseReplayTest = '企业回执死信重放后进入 Rust 离线队列，重试与版本冲突保留原审计';

const scenarios = [
  [
    'reconnect',
    'WORKBENCH_JUNIT_PATH',
    '双实例共享票据与会话广播，同一 WS 订阅多个主题并从游标续传',
    '两个真实实时网关与 Redis，关闭 WebSocket 后换票并补读连续事件。',
  ],
  [
    'duplicate',
    'WORKBENCH_JUNIT_PATH',
    '创建工作区会话并对并发请求去重，拒绝同键异参',
    '同键并发请求只创建一次运行，同键异参返回 409。',
  ],
  [
    'duplicateWebhook',
    'WORKBENCH_JUNIT_PATH',
    '企业回调校验原始字节、时间戳和原包重放，按事件去重且保留唯一消费审计',
    '合法重复回执按事件去重，业务结果和消费审计只保留一次。',
  ],
  [
    'policyTimeout',
    'EDGE_JUNIT_PATH',
    '边车收到请求却迟迟未回应时返回 504',
    '真实 Edge 发起策略请求，中转故意不回应，公开入口返回 504。',
  ],
  [
    'jobTimeout',
    'WORKBENCH_JUNIT_PATH',
    'Go 首次超时后自动重试，同一执行序列保留两次尝试',
    '真实 Go 执行器使用注入的首次超时，重试沿用原执行编号。',
  ],
  [
    'slowClientResync',
    'STAGE12_SLOW_CLIENT_JUNIT_PATH',
    '第 6 步 慢客户端 > 停止读取的客户端落后超过缓存：收到 resync_required，之前的事件连续，last_seq 是最后发出的序号，之后没有这个订阅的事件；读得快的订阅者照常收到全部事件',
    '客户端停止读套接字，网关要求慢订阅重新同步，快订阅不受影响。',
  ],
  [
    'slowClientResume',
    'STAGE12_SLOW_CLIENT_JUNIT_PATH',
    '第 6 步 慢客户端 > 按 resync_required 的 last_seq 重新订阅：补发也受积压上限约束，补齐之后的事件、接上实时事件，不会再被要求重新订阅',
    '真实网关从最后序号补齐事件后继续实时推送。',
  ],
  [
    'slowClientClose',
    'STAGE12_SLOW_CLIENT_JUNIT_PATH',
    '第 6 步 慢客户端 > 积压超过上限后 SLOW_CLIENT_TIMEOUT_MS 内一直写不出去：以关闭码 4008 断开',
    '积压持续超限时进入关闭流程，客户端收到 4008。',
  ],
  [
    'slowClientTerminate',
    'STAGE12_SLOW_CLIENT_JUNIT_PATH',
    '第 6 步 慢客户端 > 完全不读的客户端：关闭握手过了 CLOSE_TIMEOUT_MS 还没完成，网关直接断开它',
    '连接在关闭握手超时后被终止并清理订阅。',
  ],
  [
    'agentRestart',
    'WORKBENCH_JUNIT_PATH',
    'Agent Core 重启后恢复终态并可以提交新任务',
    '真实 Agent Core 进程重启并沿用原 SQLite，核对失败终态及新任务。',
  ],
  [
    'enterpriseRestart',
    'WORKBENCH_JUNIT_PATH',
    enterpriseReplayTest,
    '真实 Java 和 BFF 进程沿用原数据库，企业回调接收失败由本机注入。',
  ],
  [
    'desktopOffline',
    'WORKBENCH_JUNIT_PATH',
    enterpriseReplayTest,
    'Rust 无头程序的本机队列与真实 Edge API 联调，由脚本控制离线和恢复。',
  ],
];

function parseJunit(xml) {
  const parser = new SaxesParser();
  const path = [];
  const cases = new Map();
  let active;
  parser.on('opentag', ({ name, attributes }) => {
    if (!path.length && name !== 'testsuites' && name !== 'testsuite') {
      throw new Error('JUnit 根元素无效');
    }
    const parent = path.at(-1);
    if (
      name === 'testcase' &&
      parent === 'testsuite' &&
      path.every((tag) => tag === 'testsuite' || tag === 'testsuites')
    ) {
      active = { name: attributes.name, depth: path.length + 1, status: 'passed' };
    } else if (active?.depth === path.length) {
      if (name === 'failure' || name === 'error') active.status = 'failed';
      if (name === 'skipped' && active.status === 'passed') active.status = 'skipped';
    }
    path.push(name);
  });
  parser.on('closetag', () => {
    if (active?.depth === path.length) {
      // 重名用例无法唯一对应到要求的证据。
      cases.set(active.name, cases.has(active.name) ? 'missing' : active.status);
      active = undefined;
    }
    path.pop();
  });
  try {
    parser.write(xml).close();
    return cases;
  } catch {
    return undefined;
  }
}

export async function readFaultEvidence(env) {
  const files = new Map();
  const results = [];
  for (const [scenario, pathVariable, test, scope] of scenarios) {
    const path = env[pathVariable];
    if (!path) {
      results.push({ scenario, test, scope, status: 'not-run', pathVariable });
      continue;
    }
    if (!files.has(path)) {
      const xml = await readFile(path, 'utf8').catch(() => null);
      const cases = xml === null ? undefined : parseJunit(xml);
      const status = xml === null ? 'unreadable' : cases ? 'missing' : 'invalid';
      files.set(path, { cases, status });
    }
    const { cases, status } = files.get(path);
    results.push({
      scenario,
      test,
      scope,
      status: cases?.get(test) ?? status,
      artifact: basename(path),
    });
  }
  return results;
}

const traceId = /^(?!0{32}$)[a-f0-9]{32}$/;
const workOrderId = /^WO-\d+$/;
const externalOrderId = /^INC-\d+$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function validTimestamp(value) {
  return typeof value === 'string' && timestamp.test(value) && Number.isFinite(Date.parse(value));
}

function validKnowledge(flow) {
  if (!flow || ![flow.workspaceId, flow.sourceId, flow.answerId].every(isId)) return false;
  const { sourceId, version, status, citations, refusal } = flow;
  return (
    status === 'answered' &&
    Number.isSafeInteger(version) &&
    version > 0 &&
    Array.isArray(citations) &&
    citations.length > 0 &&
    citations.every(
      (citation) =>
        isId(citation?.chunkId) &&
        citation.sourceId === sourceId &&
        citation.version === version &&
        Number.isSafeInteger(citation.start) &&
        Number.isSafeInteger(citation.end) &&
        citation.start >= 0 &&
        citation.end > citation.start,
    ) &&
    refusal?.status === 'refused' &&
    refusal.answerId === null &&
    refusal.citationCount === 0
  );
}

function hasAttempts(attempts, statuses, field) {
  return (
    Array.isArray(attempts) &&
    attempts.length === statuses.length &&
    attempts.every(
      (entry, index) => entry?.attempt === index + 1 && entry[field] === statuses[index],
    )
  );
}

function validTask(flow) {
  if (
    !flow ||
    ![flow.workspaceId, flow.runId, flow.jobId, flow.requestId, flow.traceId, flow.ticketId].every(
      isId,
    )
  )
    return false;
  const { approval, executions, events, replayAfter, replayCount } = flow;
  if (
    !traceId.test(flow.traceId) ||
    !workOrderId.test(flow.ticketId) ||
    flow.status !== 'succeeded' ||
    !isId(approval?.callId) ||
    approval.approved !== true ||
    !Array.isArray(executions) ||
    executions.length !== 2 ||
    !Array.isArray(events) ||
    !events.every((event, index) => event?.seq === index + 1) ||
    !Number.isSafeInteger(replayAfter) ||
    replayAfter < 1 ||
    replayAfter >= events.length ||
    replayCount !== events.length - replayAfter
  )
    return false;

  const [original, replay] = executions;
  if (
    !isId(original?.executionId) ||
    !isId(replay?.executionId) ||
    original.executionId === replay.executionId ||
    original.status !== 'dead_letter' ||
    replay.status !== 'succeeded' ||
    !hasAttempts(original.attempts, ['failed', 'failed', 'failed'], 'status') ||
    !hasAttempts(replay.attempts, ['succeeded'], 'status')
  )
    return false;

  const previousEvents = events.slice(0, replayAfter);
  const replayedEvents = events.slice(replayAfter);
  const cutoff = previousEvents.at(-1);
  const final = replayedEvents.at(-1);
  const approvalIndex = previousEvents.findIndex((event) => event.status === 'waiting_approval');
  const runningIndex = previousEvents.findIndex((event) => event.status === 'running');
  return (
    approvalIndex >= 0 &&
    runningIndex > approvalIndex &&
    previousEvents.every(
      (event) => event.executionId === null || event.executionId === original.executionId,
    ) &&
    cutoff.status === 'dead_letter' &&
    cutoff.executionId === original.executionId &&
    cutoff.attempt === 3 &&
    replayedEvents.every((event) => event.executionId === replay.executionId) &&
    replayedEvents.some((event) => event.status === 'running' && event.attempt === 1) &&
    final.status === 'succeeded' &&
    final.attempt === 1
  );
}

function validAudit(audit, count) {
  return (
    Array.isArray(audit) &&
    audit.length === count &&
    audit.every(
      (entry, index) =>
        isId(entry?.requestId) &&
        validTimestamp(entry.occurredAt) &&
        (index === 0 || Date.parse(entry.occurredAt) >= Date.parse(audit[index - 1].occurredAt)),
    ) &&
    new Set(audit.map(({ requestId }) => requestId)).size === count
  );
}

function validDesktop(desktop) {
  return (
    desktop?.offlinePendingRecovered === true &&
    desktop.droppedResponseStatus === 200 &&
    desktop.replayVersion === 1 &&
    Array.isArray(desktop.concurrentStatuses) &&
    desktop.concurrentStatuses.length === 2 &&
    desktop.concurrentStatuses.includes(200) &&
    desktop.concurrentStatuses.includes(409) &&
    desktop.merged === true &&
    desktop.restartVerified === true &&
    desktop.version === 3 &&
    validAudit(desktop.audit, desktop.version) &&
    desktop.audit.every((entry, index) => entry.version === index + 1 && isId(entry.deviceId)) &&
    desktop.audit[1].deviceId !== desktop.audit[2].deviceId
  );
}

function validEnterpriseDesktop(flow) {
  if (
    !flow ||
    ![flow.workspaceId, flow.eventId, flow.traceId, flow.ticketId, flow.externalId].every(isId) ||
    !traceId.test(flow.traceId) ||
    !workOrderId.test(flow.ticketId) ||
    !externalOrderId.test(flow.externalId) ||
    flow.localStatus !== 'approved' ||
    !Array.isArray(flow.deliveries) ||
    flow.deliveries.length !== 2
  )
    return false;

  const [original, replay] = flow.deliveries;
  return (
    [original?.deliveryId, original?.requestId, replay?.deliveryId, replay?.requestId].every(
      isId,
    ) &&
    original.deliveryId !== replay.deliveryId &&
    original.requestId !== replay.requestId &&
    original.round === 1 &&
    original.status === 'dead_letter' &&
    hasAttempts(original.attempts, [503, 503, 503], 'httpStatus') &&
    replay.round === 2 &&
    replay.status === 'delivered' &&
    hasAttempts(replay.attempts, [200], 'httpStatus') &&
    [...original.attempts, ...replay.attempts].every((entry) => validTimestamp(entry.occurredAt)) &&
    validAudit(flow.enterpriseAudit, 4) &&
    flow.enterpriseAudit.every(
      ({ requestId }) => requestId !== original.requestId && requestId !== replay.requestId,
    ) &&
    validDesktop(flow.desktop)
  );
}

const flowValidators = {
  knowledge: validKnowledge,
  task: validTask,
  enterpriseDesktop: validEnterpriseDesktop,
};

export async function readWorkbenchEvidence(path) {
  if (!path) return { status: 'not-run', pathVariable: 'WORKBENCH_EVIDENCE_PATH' };
  const artifact = basename(path);
  try {
    const { schemaVersion, result, checks, flows } = JSON.parse(await readFile(path, 'utf8'));
    const { passed, failed } = checks ?? {};
    if (
      schemaVersion !== 1 ||
      !['passed', 'failed'].includes(result) ||
      !Number.isSafeInteger(passed) ||
      !Number.isSafeInteger(failed) ||
      passed < 0 ||
      failed < 0
    ) {
      return { status: 'invalid', artifact };
    }
    const validators = Object.entries(flowValidators);
    const recordedFlows = validators
      .filter(([name, validate]) => validate(flows?.[name]))
      .map(([name]) => name);
    return {
      status:
        result === 'passed' &&
        failed === 0 &&
        passed > 0 &&
        recordedFlows.length === validators.length
          ? 'passed'
          : 'failed',
      artifact,
      checks: { passed, failed },
      recordedFlows,
    };
  } catch {
    return { status: 'unreadable', artifact };
  }
}
