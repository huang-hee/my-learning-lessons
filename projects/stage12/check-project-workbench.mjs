import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const primaryId = 'g2-demo';
const secondaryId = 'g7-demo';
const fullScope = 'runs:read runs:write approvals:write';
const projectPath = '/agent-projects';

export async function projectWorkbenchMatrix({
  check,
  request,
  expectStatus,
  waitFor,
  stack,
  ticket,
  connect,
  notesForRun,
  signal,
}) {
  function client(tenantId, token) {
    const headers = tenantId ? { 'X-Stage12-Tenant': tenantId } : {};
    return {
      async get(path, status = 200, extraHeaders) {
        return expectStatus(
          await request(path, { token, headers: { ...headers, ...extraHeaders } }),
          status,
        );
      },
      async post(path, body, status, key) {
        return expectStatus(
          await request(path, {
            method: 'POST',
            token,
            body,
            headers: { ...headers, ...(key && { 'idempotency-key': key }) },
          }),
          status,
        );
      },
      ticket: () => ticket(token, headers),
    };
  }

  async function createSession(api, workspaceId) {
    const { session } = await api.post('/sessions', { workspaceId, title: '差旅核对联调' }, 201);
    assert.equal(session.workspaceId, workspaceId);
    return session;
  }

  async function createRun(api, body, status = 201, key = randomUUID()) {
    const { run } = await api.post('/runs', body, status, key);
    assert.equal(run.sessionId, body.sessionId);
    return run;
  }

  const readRun = async (api, run) => (await api.get(`/runs/${run.id}`)).run;
  const readEvents = async (api, run) => (await api.get(`/runs/${run.id}/events`)).events;
  const listProjects = (api, workspaceId) => api.get(`${projectPath}?workspaceId=${workspaceId}`);
  const readProject = async (api, { workspaceId, id }) =>
    (await api.get(`${projectPath}?workspaceId=${workspaceId}&projectId=${id}`)).project;
  function summary(project) {
    const { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt } = project;
    const active = project.versions.find(({ version }) => version === activeVersion) ?? null;
    return { id, workspaceId, name, draft, activeVersion, revision, createdAt, updatedAt, active };
  }
  const operation = async (api, project, action, body, status = 200) =>
    (await api.post(`${projectPath}/${project.id}/${action}`, body, status)).project;

  async function waitRun(api, run, status) {
    let actual;
    return waitFor(
      `项目运行进入 ${status}`,
      async () => {
        const current = await readRun(api, run);
        actual = current.status;
        return actual === status && current;
      },
      () => `，实际为 ${actual}`,
    );
  }

  async function modelRequests(input) {
    const url = new URL('/_mock/requests', stack.mockLlmBaseUrl);
    url.searchParams.set('contains', input);
    const response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      redirect: 'error',
    });
    assert.equal(response.status, 200);
    const { requests } = await response.json();
    assert.ok(requests.length > 0, '模拟模型未收到项目运行请求');
    return requests;
  }

  function assertModelConfig(requests, config) {
    for (const { messages, tools } of requests) {
      assert.ok(
        messages.some(
          ({ role, content }) => role === 'system' && content.includes(config.instructions),
        ),
        '没有向模型传入该版本的系统指令',
      );
      assert.deepEqual(
        tools.map(({ function: tool }) => tool.name).sort(),
        [...config.tools].sort(),
      );
    }
  }

  const defaults = client();
  const primary = client(primaryId);
  const secondary = client(secondaryId);
  let defaultWorkspace;
  let secondaryWorkspace;
  let teamWorkspace;
  let oldSession;
  let ownSession;
  let otherSession;

  await check('只列已签名的租户授权，各租户的写权限独立', async () => {
    const claims = {
      sub: '项目工作台联调账号',
      tenant_id: 'signed-primary',
      scope: fullScope,
    };
    const basic = client(undefined, stack.token(claims));
    assert.deepEqual(
      (await basic.get('/tenants')).tenants.map(({ id }) => id),
      ['signed-primary'],
    );
    await basic.get('/workspaces', 403, { 'X-Stage12-Tenant': 'signed-secondary' });

    const token = stack.token({
      ...claims,
      tenant_memberships: [
        { tenant_id: 'signed-secondary', name: '联调租户', scopes: ['runs:read'] },
      ],
    });
    assert.deepEqual(await client(undefined, token).get('/tenants'), {
      tenants: [
        { id: 'signed-primary', name: 'signed-primary', canWrite: true },
        { id: 'signed-secondary', name: '联调租户', canWrite: false },
      ],
      defaultTenantId: 'signed-primary',
    });
    const extra = client('signed-secondary', token);
    const { workspaces } = await extra.get('/workspaces');
    assert.equal(workspaces.length, 1);
    assert.deepEqual(await listProjects(extra, workspaces[0].id), {
      projects: [],
      canWrite: false,
    });
    await extra.post('/workspaces', { name: '只读不可创建' }, 403);
    await extra.post(
      projectPath,
      { workspaceId: workspaces[0].id, name: '只读不可创建', instructions: '联调', tools: [] },
      403,
    );
  });

  if (
    !(await check('同一账号切换租户及私有工作区，原会话归属和名单保持一致', async () => {
      assert.deepEqual(await defaults.get('/tenants'), {
        tenants: [
          { id: primaryId, name: '晴川商旅', canWrite: true },
          { id: secondaryId, name: '海岬商贸', canWrite: true },
        ],
        defaultTenantId: primaryId,
      });
      const [first, second] = await Promise.all([
        defaults.get('/workspaces'),
        secondary.get('/workspaces'),
      ]);
      assert.equal(first.workspaces.length, 1);
      assert.equal(second.workspaces.length, 1);
      [defaultWorkspace] = first.workspaces;
      [secondaryWorkspace] = second.workspaces;
      assert.equal(defaultWorkspace.name, '运营中心');
      assert.equal(secondaryWorkspace.name, '运营中心');
      assert.notEqual(defaultWorkspace.id, secondaryWorkspace.id);
      assert.deepEqual(await primary.get('/workspaces'), first);
      assert.deepEqual(
        await defaults.get('/workspaces', 200, { 'x-tenant-id': secondaryId }),
        first,
      );
      await defaults.get('/workspaces', 403, { 'X-Stage12-Tenant': 'unauthorized-tenant' });
      await client(secondaryId, stack.readKey).get('/workspaces', 403);
      oldSession = await createSession(defaults, defaultWorkspace.id);

      const { workspace } = await primary.post('/workspaces', { name: ' 差旅复核 ' }, 201);
      teamWorkspace = workspace;
      assert.equal(workspace.name, '差旅复核');
      await primary.post('/workspaces', { name: workspace.name }, 409);
      const east = (await primary.post('/workspaces', { name: '华东报销' }, 201)).workspace;
      assert.deepEqual(
        new Set((await primary.get('/workspaces')).workspaces),
        new Set([defaultWorkspace, teamWorkspace, east]),
      );
      assert.deepEqual(await secondary.get('/workspaces'), second);
      ownSession = await createSession(primary, teamWorkspace.id);
      otherSession = await createSession(secondary, secondaryWorkspace.id);
      const list = (api, id) => api.get(`/sessions?workspaceId=${id}`);
      assert.ok(
        (await list(primary, defaultWorkspace.id)).sessions.some(({ id }) => id === oldSession.id),
      );
      assert.deepEqual(
        (await list(primary, teamWorkspace.id)).sessions.map(({ id }) => id),
        [ownSession.id],
      );
      assert.deepEqual(
        (await list(secondary, secondaryWorkspace.id)).sessions.map(({ id }) => id),
        [otherSession.id],
      );
      await secondary.get(`/sessions?workspaceId=${defaultWorkspace.id}`, 404);
      await primary.get(`/sessions?workspaceId=${secondaryWorkspace.id}`, 404);
      await secondary.post(
        '/sessions',
        { workspaceId: defaultWorkspace.id, title: '外部租户' },
        404,
      );
      const otherMember = client(
        primaryId,
        stack.token({ sub: '另一名联调账号', tenant_id: primaryId, scope: fullScope }),
      );
      await otherMember.get(`/sessions?workspaceId=${teamWorkspace.id}`, 404);
    }))
  )
    return;

  await check('切换后的实时票据只订阅该租户，会话和旧运行保留原归属', async () => {
    const former = await createRun(primary, { sessionId: oldSession.id, input: '晴川商旅原会话' });
    assert.equal(former.agentSnapshot, undefined);
    await waitRun(primary, former, 'completed');
    const current = await createRun(secondary, {
      sessionId: otherSession.id,
      input: '海岬商贸新会话',
    });
    await secondary.get(`/runs/${former.id}`, 404);
    await secondary.get(`/runs/${former.id}/events`, 404);
    await secondary.get(`/runs?sessionId=${oldSession.id}`, 404);
    await primary.get(`/runs/${current.id}`, 404);
    assert.equal((await readRun(primary, former)).id, former.id);

    const channel = await connect(await secondary.ticket());
    channel.subscribe('current', `run:${current.id}`);
    channel.subscribe('former', `run:${former.id}`);
    channel.subscribe('former-session', `session:${oldSession.id}`);
    await channel.frame('current', (message) => message.type === 'subscribed');
    await channel.frame('current', (message) => message.event === 'run.completed');
    for (const id of ['former', 'former-session']) {
      assert.equal(
        (await channel.frame(id, (message) => message.type === 'error')).code,
        'not_found',
      );
      assert.deepEqual(channel.events(id), []);
    }
  });

  const config1 = { instructions: '核对差旅金额并列出计算依据。', tools: ['calculator'] };
  const config2 = {
    instructions: '先核对差旅金额，审批后保存笔记。',
    tools: ['calculator', 'save_note'],
  };
  const projectName = '差旅核对助手';
  const snapshot = (version, config) => ({
    projectId: project.id,
    projectName,
    version,
    ...config,
  });
  const payload = (input) => ({ sessionId: ownSession.id, projectId: project.id, input });
  let project;
  let first;
  let second;
  let secondInput;
  let secondKey;
  let unconfirmed;

  if (
    !(await check('草稿仅归属所选工作区，发布 v1 使用修订号且拒绝重复发布', async () => {
      const seed = { workspaceId: teamWorkspace.id, name: projectName, ...config1 };
      project = (await primary.post(projectPath, seed, 201)).project;
      assert.equal(project.workspaceId, teamWorkspace.id);
      assert.equal(project.name, projectName);
      assert.equal(project.revision, 1);
      assert.equal(project.activeVersion, null);
      assert.deepEqual(project.draft, config1);
      assert.deepEqual(project.versions, []);
      await primary.post(projectPath, seed, 409);
      const another = (
        await secondary.post(projectPath, { ...seed, workspaceId: secondaryWorkspace.id }, 201)
      ).project;
      assert.notEqual(another.id, project.id);
      assert.deepEqual((await listProjects(secondary, secondaryWorkspace.id)).projects, [
        summary(another),
      ]);
      await secondary.get(
        `${projectPath}?workspaceId=${secondaryWorkspace.id}&projectId=${project.id}`,
        404,
      );
      await primary.post('/runs', payload('项目尚未发布'), 409, randomUUID());
      assert.deepEqual((await listProjects(primary, defaultWorkspace.id)).projects, []);
      await secondary.get(`${projectPath}?workspaceId=${teamWorkspace.id}`, 404);
      await operation(secondary, project, 'draft', { revision: 1, ...config2 }, 404);
      await operation(
        primary,
        project,
        'draft',
        { revision: 1, ...config1, tools: ['request_ticket'] },
        400,
      );

      project = await operation(primary, project, 'publish', { revision: 1 });
      assert.equal(project.activeVersion, 1);
      assert.equal(project.revision, 2);
      const createdAt = project.versions[0]?.createdAt;
      assert.ok(Number.isFinite(Date.parse(createdAt)));
      assert.deepEqual(project.versions, [{ version: 1, ...config1, createdAt }]);
      await operation(primary, project, 'publish', { revision: project.revision }, 409);
      await operation(primary, project, 'draft', { revision: 1, ...config2 }, 409);
      await primary.post(
        '/runs',
        { ...payload('不能借用其他工作区项目'), sessionId: oldSession.id },
        404,
        randomUUID(),
      );
    }))
  )
    return;

  await check('同租户其他成员不能读取或修改项目，也不能用它发起运行', async () => {
    const member = client(
      primaryId,
      stack.token({ sub: '另一名联调账号', tenant_id: primaryId, scope: fullScope }),
    );
    const { workspaceId, id: projectId, revision } = project;
    const own = (await member.get('/workspaces')).workspaces[0];
    await member.get(`${projectPath}?workspaceId=${workspaceId}`, 404);
    await member.get(`${projectPath}?workspaceId=${workspaceId}&projectId=${projectId}`, 404);
    await member.get(`${projectPath}?workspaceId=${own.id}&projectId=${projectId}`, 404);
    await member.post(projectPath, { workspaceId, name: '冒用工作区', ...config1 }, 404);
    await operation(member, project, 'draft', { revision, ...config2 }, 404);
    await operation(member, project, 'publish', { revision }, 404);
    await operation(member, project, 'rollback', { revision, version: 1 }, 404);
    await member.post('/runs', payload('冒用会话'), 404, randomUUID());
    const session = await createSession(member, own.id);
    await member.post(
      '/runs',
      { ...payload('冒用项目'), sessionId: session.id },
      404,
      randomUUID(),
    );
    assert.deepEqual(await readProject(primary, project), project);
  });

  await check('v1 运行经实时网关传入指令与计算器，创建、列表和详情均回显快照', async () => {
    const input = '项目 v1 核对金额 [[scenario:tool-auto]]';
    const body = payload(input);
    const key = randomUUID();
    first = await createRun(primary, body, 201, key);
    assert.deepEqual(first.agentSnapshot, snapshot(1, config1));
    const completed = await waitRun(primary, first, 'completed');
    assert.deepEqual(completed.agentSnapshot, snapshot(1, config1));
    assert.deepEqual(
      (await primary.get(`/runs?sessionId=${ownSession.id}`)).runs.find(({ id }) => id === first.id)
        ?.agentSnapshot,
      snapshot(1, config1),
    );
    const events = await readEvents(primary, first);
    const calculated = events.find(({ eventType }) => eventType === 'tool.completed');
    assert.equal(calculated?.data.result.value, 3);
    assertModelConfig(await modelRequests(input), config1);
    await primary.post('/runs', { sessionId: ownSession.id, input }, 409, key);
  });

  if (
    !(await check('保存独立草稿后发布 v2，真实运行进入笔记审批状态', async () => {
      const published = project.versions[0];
      project = await operation(primary, project, 'draft', {
        revision: project.revision,
        ...config2,
      });
      assert.equal(project.activeVersion, 1);
      assert.deepEqual(project.draft, config2);
      assert.deepEqual(project.versions, [published]);
      project = await operation(primary, project, 'publish', { revision: project.revision });
      assert.equal(project.revision, 4);
      assert.equal(project.activeVersion, 2);
      assert.deepEqual(project.versions[0], published);
      assert.deepEqual(
        project.versions.map(({ version }) => version),
        [1, 2],
      );

      secondInput = '项目 v2 保存核对笔记 [[scenario:tool-approval]]';
      secondKey = randomUUID();
      second = await createRun(primary, payload(secondInput), 201, secondKey);
      assert.deepEqual(second.agentSnapshot, snapshot(2, config2));
      assert.deepEqual(
        (await waitRun(primary, second, 'waiting_approval')).agentSnapshot,
        snapshot(2, config2),
      );
      assert.ok(
        (await readEvents(primary, second)).some(
          ({ eventType, data }) =>
            eventType === 'tool.approval_required' && data.name === 'save_note',
        ),
      );
      assert.deepEqual(notesForRun(second), []);

      const session = await createSession(primary, teamWorkspace.id);
      unconfirmed = {
        body: { ...payload('项目 v2 创建响应丢失'), sessionId: session.id },
        key: randomUUID(),
      };
      const dropped = stack.dropNextRunCreationResponse();
      await primary.post('/runs', unconfirmed.body, 502, unconfirmed.key);
      assert.equal(dropped.status, 201, '实时网关应已创建运行，然后丢弃返回 BFF 的响应');
      // 不带原键，刷新页面只能读列表时，也要等得到这次运行。
      const [found] = await waitFor('BFF 找回响应丢失的运行', async () => {
        const { runs } = await primary.get(`/runs?sessionId=${session.id}`);
        return runs.length > 0 && runs;
      });
      assert.equal(found.input, unconfirmed.body.input);
      assert.deepEqual(found.agentSnapshot, snapshot(2, config2));
      await waitRun(primary, found, 'completed');
      const next = await createRun(primary, {
        sessionId: session.id,
        input: '找回之后的新提交',
      });
      assert.notEqual(next.id, found.id);
      unconfirmed.runId = found.id;
    }))
  )
    return;

  await check('回退只切换生效指针，审批中的运行和同键重试继承 v2 快照', async () => {
    const { versions, releases, draft, revision } = project;
    await operation(primary, project, 'rollback', { revision, version: 2 }, 409);
    project = await operation(primary, project, 'rollback', { revision, version: 1 });
    assert.equal(project.revision, revision + 1);
    assert.equal(project.activeVersion, 1);
    assert.deepEqual(project.draft, draft);
    assert.deepEqual(project.versions, versions);
    assert.deepEqual(project.releases.slice(0, -1), releases);
    assert.deepEqual(
      project.releases.map(({ action, version }) => ({ action, version })),
      [
        { action: 'publish', version: 1 },
        { action: 'publish', version: 2 },
        { action: 'rollback', version: 1 },
      ],
    );

    const reloaded = await readRun(primary, second);
    assert.equal(reloaded.status, 'waiting_approval');
    assert.deepEqual(reloaded.agentSnapshot, snapshot(2, config2));
    const retried = await createRun(primary, payload(secondInput), 200, secondKey);
    assert.equal(retried.id, second.id);
    assert.deepEqual(retried.agentSnapshot, snapshot(2, config2));

    await stack.restartBff();
    const recovered = await createRun(primary, unconfirmed.body, 200, unconfirmed.key);
    assert.equal(recovered.id, unconfirmed.runId);
    assert.deepEqual(recovered.agentSnapshot, snapshot(2, config2));
    assert.deepEqual(
      (await waitRun(primary, recovered, 'completed')).agentSnapshot,
      snapshot(2, config2),
    );
    assertModelConfig(await modelRequests(unconfirmed.body.input), config2);

    const approval = (await readEvents(primary, second)).find(
      ({ eventType }) => eventType === 'tool.approval_required',
    );
    await primary.post(
      `/runs/${second.id}/approvals/${approval.data.call_id}`,
      { decision: 'reject' },
      200,
    );
    assert.deepEqual(
      (await waitRun(primary, second, 'completed')).agentSnapshot,
      snapshot(2, config2),
    );
    assert.equal(
      (await readEvents(primary, second)).find(({ eventType }) => eventType === 'tool.failed')?.data
        .error.code,
      'tool_rejected',
    );
    assert.deepEqual(notesForRun(second), []);
    const requests = await modelRequests(secondInput);
    assert.ok(requests.length >= 2, '未观察到审批后的模型继续执行');
    assertModelConfig(requests, config2);
  });

  await check('回退后新运行用 v1，拒绝越过工具清单和伪造快照', async () => {
    const input = '回退后尝试请求笔记 [[scenario:tool-approval]]';
    const run = await createRun(primary, payload(input));
    assert.deepEqual(run.agentSnapshot, snapshot(1, config1));
    await waitRun(primary, run, 'completed');
    const events = await readEvents(primary, run);
    assert.equal(
      events.find(({ eventType }) => eventType === 'tool.failed')?.data.error.code,
      'tool_not_allowed',
    );
    assert.ok(
      !events.some(
        ({ eventType }) => eventType === 'tool.approval_required' || eventType === 'tool.completed',
      ),
    );
    assert.deepEqual(notesForRun(run), []);
    assertModelConfig(await modelRequests(input), config1);

    const before = (await primary.get(`/runs?sessionId=${ownSession.id}`)).runs.map(({ id }) => id);
    for (const fields of [
      { agentSnapshot: snapshot(2, config2) },
      { agent_snapshot: snapshot(2, config2) },
      { version: 2 },
      { tools: ['save_note'] },
    ]) {
      await primary.post(
        '/runs',
        { ...payload('额外配置字段应拒绝'), ...fields },
        400,
        randomUUID(),
      );
    }
    await primary.post(
      '/runs',
      {
        sessionId: ownSession.id,
        projectId: project.id,
        knowledge: { answerId: randomUUID(), title: '差旅笔记' },
      },
      400,
      randomUUID(),
    );
    assert.deepEqual(
      (await primary.get(`/runs?sessionId=${ownSession.id}`)).runs.map(({ id }) => id),
      before,
    );
  });

  await check('重启后仍可按工作区读取项目与历史运行，各版本快照保持不变', async () => {
    await stack.restartBff();
    await stack.restartAgent();
    assert.deepEqual(await listProjects(primary, teamWorkspace.id), {
      projects: [summary(project)],
      canWrite: true,
    });
    assert.deepEqual(await readProject(primary, project), project);
    assert.deepEqual((await readRun(primary, first)).agentSnapshot, snapshot(1, config1));
    assert.deepEqual((await readRun(primary, second)).agentSnapshot, snapshot(2, config2));
    await secondary.get(`/runs/${second.id}`, 404);
  });
}
