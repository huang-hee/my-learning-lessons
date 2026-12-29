import { createApp } from './app.ts';
import type { LessonFlow } from './app.ts';
import { json, listen } from './http.ts';
import { opaque } from './protocol.ts';
import type { ClientConfig } from './protocol.ts';
import { createProvider } from './provider.ts';
import type { ProviderOptions } from './provider.ts';

export interface LabOptions extends Omit<ProviderOptions, 'now'> {
  /** 两个应用在身份方登记了登出通知地址 */
  backchannel?: boolean;
  /** 客户端密钥，不写就随机生成 */
  secret?: string;
}

/** 起一个身份方，再起差旅、财务两个应用，时钟由 advance 拨动 */
export async function openLab(flow: LessonFlow, options: LabOptions = {}) {
  let clock = Date.now();
  const now = () => clock;
  type Provider = Awaited<ReturnType<typeof createProvider>>;
  let provider: Provider | undefined;
  const identity = await listen(
    (request) => provider?.handle(request) ?? json({ error: 'starting' }, 503),
  );
  const apps = new Map<string, ReturnType<typeof createApp>>();
  let integration: Awaited<ReturnType<typeof listen>>;
  try {
    provider = await createProvider(identity.origin, { ...options, now });
    integration = await listen((request) => {
      const app = apps.get(new URL(request.url).pathname.split('/')[1] ?? '');
      return app ? app(request) : json({ error: 'not_found' }, 404);
    });
  } catch (error) {
    await identity.close();
    throw error;
  }

  const problems: unknown[] = [];
  const clients = new Map<string, ClientConfig>();
  for (const id of ['travel', 'finance']) {
    const base = `${integration.origin}/${id}`;
    const secret = options.secret ?? opaque();
    const callback = `${base}/callback`;
    provider.registrations.set(id, {
      secret,
      callback,
      ...(options.backchannel && { backchannelLogout: `${base}/backchannel-logout` }),
    });
    // 实验里不等真实的 30 秒：陌生的 kid 一出现就允许重新取公钥
    const config = { issuer: provider.issuer, id, secret, callback, jwksCooldown: 0, now };
    clients.set(id, config);
    apps.set(
      id,
      createApp(config, flow, (error) => problems.push(error)),
    );
  }

  return {
    apps: integration.origin,
    idp: identity.origin,
    origins: [integration.origin, identity.origin],
    clients,
    provider,
    metrics: provider.metrics,
    /** 应用处理请求时接住的异常，排错和判题说明用 */
    problems,
    now,
    advance: (ms: number) => {
      clock += ms;
    },
    close: () => Promise.all([integration.close(), identity.close()]),
  };
}
