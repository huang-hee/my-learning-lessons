import { fileURLToPath } from 'node:url';
import { inspect, isDeepStrictEqual } from 'node:util';
import { test } from 'vitest';
import {
  containerPort,
  publishedPort,
  readCompose,
  roles,
  runHealthProbe,
  startLocal,
  validateHealthTiming,
} from '../dev/local.ts';

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));

function compose() {
  const { services } = readCompose(target);
  if (!roles.every((role) => services?.[role])) {
    throw new Error('compose.yaml 缺少 gateway、backend 或 catalog');
  }
  return services;
}

class CheckFailure extends Error {}

function describeValue(value: unknown): string {
  return inspect(value, {
    customInspect: false,
    depth: 4,
    maxArrayLength: 12,
    maxStringLength: 300,
  });
}

function fail(explanation: string, expected: string, actual: string): never {
  throw new CheckFailure(`${explanation}\n期望：${expected}\n实际：${actual}`);
}

function assertEqual(actual: unknown, expected: unknown, explanation: string): void {
  if (!isDeepStrictEqual(actual, expected)) {
    fail(explanation, describeValue(expected), describeValue(actual));
  }
}

function check(title: string, expectation: string, run: () => void | Promise<void>): void {
  test(title, async () => {
    try {
      await run();
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      fail(
        '读取配置或运行本地验证时遇到错误。',
        expectation,
        error instanceof Error ? error.message || error.name : describeValue(error),
      );
    }
  });
}

check(
  '仅网关用可配置的回环端口对宿主机提供入口',
  '仅 gateway 在 127.0.0.1 发布端口，宿主机端口由 WORKBENCH_PORT 配置。',
  () => {
    const services = compose();
    const ports = services.gateway.ports?.map(publishedPort) ?? [];
    const port = ports[0];
    if (
      ports.length !== 1 ||
      port?.host !== '127.0.0.1' ||
      !/^\$\{WORKBENCH_PORT:-\d+\}$/.test(port.published ?? '') ||
      port.target !== containerPort(services.gateway) ||
      port.protocol !== 'tcp'
    ) {
      fail(
        '网关的宿主机入口配置错误。检查 gateway 的 ports。',
        `单个 TCP 入口，宿主机地址 127.0.0.1、端口来自 WORKBENCH_PORT 的默认值，转发到容器端口 ${containerPort(services.gateway)}。`,
        describeValue(services.gateway.ports ?? []),
      );
    }
    for (const role of ['backend', 'catalog'] as const) {
      assertEqual(
        services[role].ports ?? [],
        [],
        `${role} 配置了宿主机入口。去掉它的 ports，让 Compose 网络转发请求。`,
      );
    }
  },
);

check(
  '容器按服务名转发，回读配置指定的制度版本',
  '三项服务在 Compose 网络连通，gateway 访问 backend，backend 访问 catalog，查询返回指定版本。',
  async () => {
    for (const [version, perNightCny] of [
      ['1', 500],
      ['2', 650],
    ] as const) {
      const stack = await startLocal(target, 0, version);
      try {
        assertEqual(
          await stack.get('/policy'),
          {
            status: 200,
            body: {
              library: 'travel',
              documentId: 'expense-policy',
              version: Number(version),
              perNightCny,
              needsHumanReview: true,
            },
          },
          '查询回读的制度结果错误。检查服务地址、POLICY_VERSION 和转发响应。',
        );
      } finally {
        await stack.close();
      }
    }
  },
);

check(
  '三项健康检查验证真正就绪，目录初始化中探针失败',
  '三项健康检查可运行本课探针，启动窗口覆盖目录初始化，探针在服务链就绪后才成功。',
  async () => {
    const services = compose();
    validateHealthTiming(services);
    const stack = await startLocal(target, 60_000);
    try {
      for (const role of roles) {
        const code = await runHealthProbe(target, services[role], stack.port[role]);
        if (code === 0) {
          fail(
            `${role} 在目录初始化中被当成就绪。检查探针访问路径。`,
            '探针访问 /readyz，退出码非 0。',
            `探针退出码 ${code}。`,
          );
        }
      }
      await stack.restoreCatalog();
      for (const role of roles) {
        const code = await runHealthProbe(target, services[role], stack.port[role]);
        if (code !== 0) {
          fail(
            `目录已恢复，${role} 仍未就绪。检查探针路径和上游连接。`,
            '探针退出码 0。',
            `探针退出码 ${code}。`,
          );
        }
      }
    } finally {
      await stack.close();
    }
  },
);

check(
  '网关等待后端健康，后端等待目录健康',
  'gateway 等待 backend，backend 等待 catalog，均使用 service_healthy。',
  () => {
    const services = compose();
    for (const [from, to] of [
      ['gateway', 'backend'],
      ['backend', 'catalog'],
    ] as const) {
      const dependencies = services[from].depends_on;
      const rule = !Array.isArray(dependencies) ? dependencies?.[to] : undefined;
      if (rule?.condition !== 'service_healthy' || (rule.required ?? true) !== true) {
        fail(
          `${from} 没有等待 ${to} 健康。检查 depends_on。`,
          '以 service_healthy 为必需依赖。',
          describeValue(dependencies),
        );
      }
    }
  },
);

check(
  '依赖下线时，网关仍存活并提示制度暂不可用',
  '查询链路断开时仍能访问网关存活接口，转发会区分暂不能连接与上游返回的其他错误。',
  async () => {
    const stack = await startLocal(target);
    try {
      await stack.stopCatalog();
      assertEqual(
        await stack.get('/livez'),
        { status: 200, body: { live: true } },
        '依赖下线影响了存活接口。/livez 只检查网关进程。',
      );
      for (const path of ['/readyz', '/policy']) {
        assertEqual(
          await stack.get(path),
          { status: 503, body: { reason: 'policy_unavailable' } },
          `${path} 没有表达依赖不可用。检查 relay 对断连和上游 503 的处理。`,
        );
      }
      await stack.restoreCatalog(500);
      assertEqual(
        await stack.get('/policy'),
        { status: 502, body: { reason: 'upstream_error' } },
        '目录能连接但返回了 500。检查 relay 对其他上游非成功状态的处理。',
      );
    } finally {
      await stack.close();
    }
  },
);

check(
  '依赖恢复后，同一个网关可以再次读到真实制度',
  '目录停止并恢复后，原来的网关可以再次请求到制度。',
  async () => {
    const stack = await startLocal(target);
    try {
      const before = await stack.get('/policy');
      await stack.stopCatalog();
      const interrupted = await stack.get('/policy');
      await stack.restoreCatalog();
      const resumed = await stack.get('/policy');
      assertEqual(
        [before.status, interrupted.status, resumed.status],
        [200, 503, 200],
        '故障前、中、后的状态不一致。检查断连状态和恢复后的重新查询。',
      );
      assertEqual(
        resumed.body,
        before.body,
        '恢复后返回了不同结果。检查响应是否从目录回读原制度。',
      );
    } finally {
      await stack.close();
    }
  },
);
