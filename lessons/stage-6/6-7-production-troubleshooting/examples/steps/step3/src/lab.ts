// 差旅核对的教学样本。两个库有同名文档，政策编号只在库内比较。
export const samples = ['travel-primary', 'travel-canary', 'finance-primary'] as const;
export type Sample = (typeof samples)[number];
export type Library = 'travel' | 'finance';
export type Scenario = 'rollout' | 'deadline' | 'stale-cache';
export type Action = 'rollback' | 'evidence-only' | 'refresh-travel-cache';
export type Signal = 'ok' | 'template_missing' | 'enrichment_timeout';

export interface Citation {
  library: Library;
  version: number;
  limit: number;
}

export interface Probe {
  requestId: string;
  sample: Sample;
  build: 'stable' | 'canary';
  status: number;
  signal: Signal;
  mode: 'draft' | 'manual' | 'error';
  citation: Citation | null;
  expected: Citation;
}

const current: Record<Library, Citation> = {
  travel: { library: 'travel', version: 2, limit: 650 },
  finance: { library: 'finance', version: 1, limit: 550 },
};

export function readSource(library: Library): Citation {
  return { ...current[library] };
}

export function sameCitation(actual: Citation | null, expected: Citation): boolean {
  return (
    actual?.library === expected.library &&
    actual.version === expected.version &&
    actual.limit === expected.limit
  );
}

export function createLab(scenario: Scenario) {
  // 缓存和操作的作用范围都只在这一个实验实例。
  const priorTravel = { library: 'travel', version: 1, limit: 500 } as const;
  const cache = new Map<Library, Citation>([
    ['travel', scenario === 'stale-cache' ? priorTravel : current.travel],
    ['finance', current.finance],
  ]);
  const logs: Probe[] = [];
  const canaryHasTemplate = scenario !== 'rollout';
  const travelEnrichmentAvailable = scenario !== 'deadline';
  let canaryActive = true;
  let evidenceOnly = false;

  function probe(sample: Sample): Probe {
    const library = sample === 'finance-primary' ? 'finance' : 'travel';
    const build = sample === 'travel-canary' && canaryActive ? 'canary' : 'stable';
    const expected = readSource(library);

    // 夹具返回超时结果，保留调用点和影响范围，省去真实等待。
    let signal: Signal = 'ok';
    if (!canaryHasTemplate && build === 'canary') signal = 'template_missing';
    if (!travelEnrichmentAvailable && library === 'travel' && !evidenceOnly) {
      signal = 'enrichment_timeout';
    }
    const failed = signal !== 'ok';
    if (!failed && !cache.has(library)) cache.set(library, expected);
    const cached = cache.get(library);
    const entry: Probe = {
      requestId: `review-${logs.length + 1}`,
      sample,
      build,
      status: signal === 'template_missing' ? 500 : signal === 'enrichment_timeout' ? 504 : 200,
      signal,
      mode: failed ? 'error' : evidenceOnly && library === 'travel' ? 'manual' : 'draft',
      citation: failed || !cached ? null : { ...cached },
      expected: { ...expected },
    };
    logs.push(entry);
    return entry;
  }

  function mitigate(action: Action) {
    switch (action) {
      case 'rollback':
        canaryActive = false;
        break;
      case 'evidence-only':
        evidenceOnly = true;
        break;
      case 'refresh-travel-cache':
        cache.delete('travel');
        break;
    }
  }

  return {
    probe,
    mitigate,
    replay: () => samples.map(probe),
    logs: () => [...logs],
  };
}
