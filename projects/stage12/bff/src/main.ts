import { createAgentClient } from './agent.ts';
import { createBffApp } from './app.ts';
import { createEnterpriseApi } from './enterprise.ts';
import { createKnowledgeApi } from './knowledge.ts';
import { createRunnerApi } from './task-runner.ts';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? '4072');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT 必须是 1 至 65535 的整数');
}

const agentUrl = process.env.AGENT_URL ?? 'http://127.0.0.1:4020';
const realtimeUrl = process.env.REALTIME_URL ?? 'http://127.0.0.1:4030';
const knowledgeUrl = process.env.KNOWLEDGE_URL;
const knowledgeToken = process.env.KNOWLEDGE_INTERNAL_TOKEN;
const knowledge =
  knowledgeUrl && knowledgeToken
    ? createKnowledgeApi({ url: knowledgeUrl, internalToken: knowledgeToken })
    : undefined;
const taskUrl = process.env.TASK_URL;
const taskToken = process.env.TASK_INTERNAL_TOKEN;
const runner =
  taskUrl && taskToken ? createRunnerApi({ url: taskUrl, internalToken: taskToken }) : undefined;
const enterpriseUrl = process.env.ENTERPRISE_URL;
const enterpriseToken = process.env.ENTERPRISE_INTERNAL_TOKEN;
const enterprise =
  enterpriseUrl && enterpriseToken
    ? createEnterpriseApi({ url: enterpriseUrl, internalToken: enterpriseToken })
    : undefined;
const apiKey = required('UPSTREAM_API_KEY');
const allowedOrigins = (
  process.env.ALLOWED_ORIGINS ?? 'http://localhost:5178,http://127.0.0.1:5178'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = createBffApp({
  databasePath: process.env.DB_PATH ?? 'data/stage12-bff.db',
  internalToken: required('BFF_INTERNAL_TOKEN'),
  agent: createAgentClient({ agentUrl, realtimeUrl, apiKey }),
  knowledge,
  runner,
  enterprise,
  realtimeUrl,
  apiKey,
  allowedOrigins,
});

app.server.listen(port, host, () => console.log(`Stage 12 BFF listening on ${host}:${port}`));

function shutdown(): void {
  void app.close().catch((error: unknown) => {
    console.error('BFF 退出失败', error);
    process.exitCode = 1;
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

function required(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`必须设置 ${name}`);
  return value;
}
