export const targets = {
  windowDays: 30,
  availability: 0.999,
  p95Ms: 800,
};

export function summarizeSample(observations, { elapsedMs, concurrency }) {
  // 调用方只发送有效请求。失败和超时留在可用性分母，P95 只取成功样本。
  const latencies = observations
    .filter(({ result }) => result === 'passed')
    .map(({ elapsedMs }) => elapsedMs)
    .sort((left, right) => left - right);
  const p95Index = Math.ceil(latencies.length * 0.95) - 1;
  return {
    scope: 'loopback-edge-session-list',
    window: 'single-local-sample',
    sloAssessment: 'not-assessed',
    referenceTargets: targets,
    concurrency,
    requests: observations.length,
    successes: latencies.length,
    failures: observations.length - latencies.length,
    availability: observations.length ? latencies.length / observations.length : null,
    p95Ms: latencies[p95Index] ?? null,
    elapsedMs,
    observedRequestsPerSecond: elapsedMs > 0 ? (observations.length * 1000) / elapsedMs : null,
    observations,
  };
}

export function estimateUnitCost({ completed, budgetMicros, charges }) {
  const totalMicros = Object.values(charges).reduce((total, amount) => total + amount, 0);
  return {
    completed,
    budgetMicros,
    charges,
    totalMicros,
    perCompletionMicros: completed > 0 ? totalMicros / completed : null,
    budgetResult:
      completed === 0 ? 'undefined' : totalMicros <= budgetMicros * completed ? 'within' : 'over',
  };
}

export function costExample() {
  return {
    scope: 'simulated-costs',
    currency: 'CNY',
    unit: 'micro-yuan',
    journeys: [
      {
        name: '知识问答',
        attempts: 820,
        ...estimateUnitCost({
          completed: 800,
          budgetMicros: 50_000,
          charges: {
            modelSuccessful: 34_000_000,
            modelFailedAndRetried: 2_000_000,
            retrieval: 8_000_000,
            allocatedInfrastructure: 4_000_000,
          },
        }),
      },
      {
        name: '审批工单',
        attempts: 220,
        ...estimateUnitCost({
          completed: 200,
          budgetMicros: 100_000,
          charges: {
            model: 10_000_000,
            jobExecution: 4_000_000,
            failedAndRetriedJobs: 2_000_000,
            allocatedInfrastructure: 3_000_000,
          },
        }),
      },
      {
        name: '企业回执到桌面同步',
        attempts: 108,
        ...estimateUnitCost({
          completed: 100,
          budgetMicros: 30_000,
          charges: {
            deliveryAndSync: 1_800_000,
            failedAndRetriedDeliveries: 600_000,
            allocatedInfrastructure: 1_600_000,
          },
        }),
      },
    ],
  };
}
