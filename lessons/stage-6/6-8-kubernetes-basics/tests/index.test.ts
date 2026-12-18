import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { test } from 'vitest';
import { respond } from '../solution/app/response.mjs';

type ManifestHeader = { apiVersion?: string; kind?: string; metadata?: { name?: string } };

type Labels = Record<string, string>;
type Port = number | string;
type LabelExpression = { key: string; operator: string; values?: string[] };
type PodSelector = { matchLabels?: Labels; matchExpressions?: LabelExpression[] };
type Probe = {
  httpGet?: { path?: string; port?: Port; scheme?: string; host?: string };
  exec?: unknown;
  grpc?: unknown;
  tcpSocket?: unknown;
  initialDelaySeconds?: number;
  timeoutSeconds?: number;
  periodSeconds?: number;
  successThreshold?: number;
  failureThreshold?: number;
  terminationGracePeriodSeconds?: number;
};
type ProbeName = 'readinessProbe' | 'livenessProbe' | 'startupProbe';
type Container = {
  name?: string;
  ports?: { name?: string; containerPort?: number; protocol?: string }[];
  readinessProbe?: Probe;
  livenessProbe?: Probe;
  startupProbe?: Probe;
};
type Deployment = {
  apiVersion?: string;
  kind?: string;
  metadata?: { name?: string };
  spec?: {
    replicas?: number;
    selector?: PodSelector;
    template?: { metadata?: { labels?: Labels }; spec?: { containers?: Container[] } };
    strategy?: { type?: string; rollingUpdate?: { maxSurge?: Port; maxUnavailable?: Port } };
    minReadySeconds?: number;
    progressDeadlineSeconds?: number;
    revisionHistoryLimit?: number;
  };
};
type Service = {
  apiVersion?: string;
  kind?: string;
  metadata?: { name?: string };
  spec?: {
    selector?: Labels;
    ports?: { port?: number; targetPort?: Port; protocol?: string }[];
    publishNotReadyAddresses?: boolean;
    type?: string;
    clusterIP?: string;
  };
};

const target =
  process.env['LESSON_TARGET'] ?? fileURLToPath(new URL('../solution', import.meta.url));

function manifest<T>(name: string, apiVersion: string, kind: string): T {
  const file = `k8s/${name}.json`;
  let value: ManifestHeader | null;
  try {
    value = JSON.parse(readFileSync(join(target, file), 'utf8')) as ManifestHeader | null;
  } catch {
    throw new Error(
      `无法读取 ${file}\n期望：文件存在且是可解析的 JSON\n实际：文件缺失或 JSON 无法解析`,
    );
  }
  check(
    value?.apiVersion === apiVersion &&
      value.kind === kind &&
      value.metadata?.name === 'travel-policy',
    `${file} 无法定位本课资源`,
    `${apiVersion} 的 ${kind}/travel-policy`,
    { apiVersion: value?.apiVersion, kind: value?.kind, name: value?.metadata?.name },
  );
  return value as T;
}

const deployment = () => manifest<Deployment>('deployment', 'apps/v1', 'Deployment').spec;
const service = () => manifest<Service>('service', 'v1', 'Service').spec;
const app = () => {
  const containers = deployment()?.template?.spec?.containers;
  return Array.isArray(containers)
    ? containers.find((container) => container?.name === 'policy')
    : undefined;
};

function check(passed: boolean, problem: string, expected: string, actual: unknown) {
  if (passed) return;
  const detail =
    actual === undefined ? '缺失' : inspect(actual, { breakLength: Infinity, compact: true });
  throw new Error(`${problem}\n期望：${expected}\n实际：${detail}`);
}

function labelEntries(selector: Labels | undefined) {
  if (selector == null) return [];
  if (typeof selector !== 'object' || Array.isArray(selector)) return undefined;
  return Object.entries(selector);
}

function matchesLabels(entries: [string, string][], labels: Labels) {
  return entries.every(
    ([key, value]) =>
      typeof value === 'string' && Object.hasOwn(labels, key) && labels[key] === value,
  );
}

function matchesExpression(expression: LabelExpression, labels: Labels) {
  const key = expression?.key;
  const values = expression?.values ?? [];
  if (typeof key !== 'string' || key.length === 0 || !Array.isArray(values)) return false;
  const hasLabel = Object.hasOwn(labels, key);
  const value = labels[key];
  const validSet = values.length > 0 && values.every((candidate) => typeof candidate === 'string');
  switch (expression.operator) {
    case 'In':
      return validSet && hasLabel && value !== undefined && values.includes(value);
    case 'NotIn':
      return validSet && (!hasLabel || value === undefined || !values.includes(value));
    case 'Exists':
      return values.length === 0 && hasLabel;
    case 'DoesNotExist':
      return values.length === 0 && !hasLabel;
    default:
      return false;
  }
}

function appPort(port: Port | undefined) {
  if (typeof port !== 'string') return port;
  const ports = app()?.ports;
  return Array.isArray(ports)
    ? ports.find((entry) => entry?.name === port && (entry.protocol ?? 'TCP') === 'TCP')
        ?.containerPort
    : undefined;
}

function statuses(probe: Probe | undefined, name: ProbeName) {
  if (probe == null) return [];
  const get = probe.httpGet;
  check(
    get != null &&
      (get.host ?? '') === '' &&
      (get.scheme == null || get.scheme === '' || get.scheme === 'HTTP') &&
      probe.exec == null &&
      probe.grpc == null &&
      probe.tcpSocket == null,
    `${name} 没有使用本课的 Pod IP HTTP 探针`,
    '仅配置 httpGet，使用 HTTP，host 留空或省略',
    probe,
  );
  const timing = {
    initialDelaySeconds: probe.initialDelaySeconds,
    timeoutSeconds: probe.timeoutSeconds,
    periodSeconds: probe.periodSeconds,
    successThreshold: probe.successThreshold,
    failureThreshold: probe.failureThreshold,
  };
  for (const [field, value] of Object.entries(timing)) {
    const secondsOrCount = value ?? 0;
    const oneSuccess = field === 'successThreshold' && name !== 'readinessProbe';
    check(
      Number.isInteger(secondsOrCount) &&
        secondsOrCount >= 0 &&
        secondsOrCount <= 2 ** 31 - 1 &&
        (!oneSuccess || secondsOrCount <= 1),
      `${name}.${field} 的值无效`,
      oneSuccess ? '使用默认值或设为 1' : '省略或填写非负的 32 位整数',
      value,
    );
  }
  const grace = probe.terminationGracePeriodSeconds;
  if (grace != null) {
    check(
      name !== 'readinessProbe' && Number.isInteger(grace) && grace >= 1,
      `${name}.terminationGracePeriodSeconds 的值无效`,
      name === 'readinessProbe' ? '就绪探针省略该字段' : '填写至少 1 秒的整数',
      grace,
    );
  }

  const path = get?.path;
  if (typeof path !== 'string' || appPort(get?.port) !== 8080) return [];
  const pathname = URL.parse(path, 'http://localhost')?.pathname;
  if (!pathname) return [];
  const scenarios = [
    { release: 'v1', elapsedMs: 0 },
    { release: 'v2', elapsedMs: 7000 },
    { release: 'bad', elapsedMs: 7000 },
  ];
  return scenarios.map((state) => respond(pathname, { ...state, pod: '判题' }).status);
}

function budget(value: Port, replicas: number, round: typeof Math.ceil) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+%$/.test(value)
    ? round((Number.parseInt(value, 10) / 100) * replicas)
    : NaN;
}

test('Deployment 维持两个期望副本', () => {
  const replicas = deployment()?.replicas;
  check(replicas === 2, '副本数不符', '在 deployment.json 声明 2 个期望副本', replicas ?? 1);
});

test('Deployment 的选择器匹配自己的 Pod 模板', () => {
  const spec = deployment();
  const selector = spec?.selector;
  const labels = spec?.template?.metadata?.labels ?? {};
  const entries = labelEntries(selector?.matchLabels);
  const expressions = selector?.matchExpressions ?? [];
  check(
    entries !== undefined &&
      Array.isArray(expressions) &&
      entries.length + expressions.length > 0 &&
      matchesLabels(entries, labels) &&
      expressions.every((expression) => matchesExpression(expression, labels)),
    'Deployment 的选择器缺失、条件无效或与 Pod 标签不匹配',
    'spec.selector 至少有一个条件，且模板标签满足 matchLabels 和 matchExpressions 的全部条件',
    { selector, labels },
  );
});

test('Service 选择本课 Pod 并避开未就绪的端点', () => {
  const spec = service();
  const labels = deployment()?.template?.metadata?.labels ?? {};
  const entries = labelEntries(spec?.selector);
  check(
    entries !== undefined &&
      entries.length > 0 &&
      matchesLabels(entries, labels) &&
      (spec?.publishNotReadyAddresses ?? false) === false,
    'Service 找不到本课 Pod 或把未就绪的 Pod 当作可用',
    '选择条件命中本课 Pod，并让未就绪的地址保持未就绪',
    {
      selector: spec?.selector,
      labels,
      publishNotReadyAddresses: spec?.publishNotReadyAddresses ?? false,
    },
  );
});

test('集群内 Service 的 80 端口转发到容器的 8080', () => {
  const spec = service();
  const ports = spec?.ports;
  const port = Array.isArray(ports)
    ? ports.find((entry) => entry?.port === 80 && (entry.protocol ?? 'TCP') === 'TCP')
    : undefined;
  const destination = port && appPort(port.targetPort ?? port.port);
  check(
    (spec?.type ?? 'ClusterIP') === 'ClusterIP' &&
      spec?.clusterIP !== 'None' &&
      destination === 8080,
    'Service 的访问方式或目标端口不符',
    '通过 ClusterIP 的 TCP 80 访问实际监听的 8080，可用数字或有定义的端口名',
    { type: spec?.type ?? 'ClusterIP', clusterIP: spec?.clusterIP, destination },
  );
});

test('就绪探针只在服务能够回答时通过', () => {
  const container = app();
  const startup = container?.startupProbe;
  if (startup != null) {
    const actual = statuses(startup, 'startupProbe');
    check(
      actual.join(',') === '200,200,200',
      'startupProbe 阻止了后续就绪和存活检查',
      '可省略启动探针。若配置，请访问 8080 的存活路径，让预热中、新版就绪、坏版均通过启动检查',
      { probe: startup, statuses: actual },
    );
  }

  const probe = container?.readinessProbe;
  const actual = statuses(probe, 'readinessProbe');
  check(
    actual.join(',') === '503,200,503',
    '就绪探针没有反映服务接单状态',
    '访问 8080 的就绪路径，预热中、新版就绪、坏版分别返回 503、200、503',
    { probe, statuses: actual },
  );

  const startupDelay = startup?.initialDelaySeconds ?? 0;
  const readinessDelay = probe?.initialDelaySeconds ?? 0;
  const deadline = deployment()?.progressDeadlineSeconds ?? 600;
  if (Number.isInteger(deadline) && deadline > 0) {
    check(
      Math.max(startupDelay, readinessDelay) <= deadline,
      '探针初始等待超过本课的发布进展期限',
      'startupProbe 和 readinessProbe 的 initialDelaySeconds 均不超过 progressDeadlineSeconds',
      {
        'startupProbe.initialDelaySeconds': startupDelay,
        'readinessProbe.initialDelaySeconds': readinessDelay,
        progressDeadlineSeconds: deadline,
      },
    );
  }
});

test('存活探针在预热和坏版不就绪期间仍能通过', () => {
  const probe = app()?.livenessProbe;
  const actual = statuses(probe, 'livenessProbe');
  check(
    actual.join(',') === '200,200,200',
    '存活探针缺失或把活着但不接单的进程当作故障',
    '访问 8080 的存活路径，三个存活进程都返回 200',
    { probe, statuses: actual },
  );
});

test('滚动更新最多多起一个副本并保持两个可用', () => {
  const spec = deployment();
  const strategy = spec?.strategy;
  const count = spec?.replicas ?? 1;
  const surge = budget(strategy?.rollingUpdate?.maxSurge ?? '25%', count, Math.ceil);
  const unavailable = budget(strategy?.rollingUpdate?.maxUnavailable ?? '25%', count, Math.floor);
  check(
    (strategy?.type ?? 'RollingUpdate') === 'RollingUpdate' &&
      surge === 1 &&
      unavailable === 0 &&
      count === 2,
    '滚动策略可能先减少旧版容量或多起过多副本',
    '两个期望副本，额外副本预算为 1，不可用预算为 0',
    { type: strategy?.type ?? 'RollingUpdate', surge, unavailable, count },
  );
});

test('新 Pod 持续就绪后才算可用且发布停滞有期限', () => {
  const spec = deployment();
  const ready = spec?.minReadySeconds ?? 0;
  const deadline = spec?.progressDeadlineSeconds ?? 600;
  check(
    Number.isInteger(ready) &&
      ready >= 5 &&
      Number.isInteger(deadline) &&
      deadline >= ready + 8 &&
      deadline <= 90,
    '观察窗口太短或坏版停滞过久',
    '至少持续就绪 5 秒，进度期限在该值加 8 秒到 90 秒之间',
    { minReadySeconds: ready, progressDeadlineSeconds: deadline },
  );
});

test('Deployment 保留至少一个旧修订供回滚', () => {
  const history = deployment()?.revisionHistoryLimit ?? 10;
  check(
    Number.isInteger(history) && history >= 1,
    '旧修订可能在完成发布后被清掉',
    '至少保留 1 个旧修订',
    history,
  );
});
