import { createApp } from './app.ts';
import type { LessonFlow } from './app.ts';
import { json, listen } from './http.ts';
import { createProvider } from './provider.ts';

export async function openLab(
  flow: LessonFlow,
  providerOptions: Omit<Parameters<typeof createProvider>[0], 'now'> = {},
) {
  let clock = Date.now();
  const now = () => clock;
  const provider = await createProvider({ ...providerOptions, now });
  const identity = await listen(provider.handle);
  const apps = new Map<string, ReturnType<typeof createApp>>();
  let integration: Awaited<ReturnType<typeof listen>>;
  try {
    integration = await listen((request) => {
      const app = apps.get(new URL(request.url).pathname.split('/')[1] ?? '');
      return app ? app(request) : json({ error: 'not_found' }, 404);
    });
  } catch (error) {
    await identity.close();
    throw error;
  }
  for (const id of ['travel', 'finance']) {
    const callback = new URL(`/${id}/callback`, integration.origin).href;
    provider.registrations.set(id, callback);
    apps.set(
      id,
      createApp(
        {
          issuer: identity.origin,
          verificationKey: provider.publicKey,
          id,
          callback,
          now,
        },
        flow,
      ),
    );
  }

  return {
    apps: integration.origin,
    issuer: identity.origin,
    origins: [integration.origin, identity.origin],
    metrics: provider.metrics,
    advance: (ms: number) => {
      clock += ms;
    },
    close: () => Promise.all([integration.close(), identity.close()]),
  };
}
