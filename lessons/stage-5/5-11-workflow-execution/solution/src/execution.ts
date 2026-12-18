export type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
export type RunStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface Graph {
  readonly nodes: readonly { id: string }[];
  readonly edges: readonly { source: string; target: string }[];
}

export interface StepState {
  readonly status: StepStatus;
  readonly attempt: number;
  readonly output?: string;
  readonly error?: string;
}

export interface Execution {
  readonly runId: number;
  readonly status: RunStatus;
  readonly steps: Readonly<Record<string, StepState>>;
  readonly events: readonly { stepId: string; status: StepStatus; attempt: number }[];
}

export type ExecuteStep = (request: {
  stepId: string;
  attempt: number;
  inputs: Readonly<Record<string, string>>;
  signal: AbortSignal;
}) => Promise<string>;

export function initialExecution(graph: Graph): Execution {
  return {
    runId: 0,
    status: 'idle',
    steps: Object.fromEntries(graph.nodes.map(({ id }) => [id, { status: 'pending', attempt: 0 }])),
    events: [],
  };
}

// #region dependencies
function nextStep(graph: Graph, execution: Execution) {
  for (const { id } of graph.nodes) {
    if (execution.steps[id]!.status !== 'pending') continue;

    const parents = graph.edges.filter((edge) => edge.target === id).map((edge) => edge.source);
    const status = parents.map((parent) => execution.steps[parent]!.status);
    if (status.some((state) => state === 'failed' || state === 'blocked')) {
      return { id, blocked: true, inputs: {} };
    }
    if (status.every((state) => state === 'completed')) {
      const inputs = Object.fromEntries(
        parents.map((parent) => [parent, execution.steps[parent]!.output!]),
      );
      return { id, blocked: false, inputs };
    }
  }
  return undefined;
}
// #endregion dependencies

export function createExecution(graph: Graph, onChange: (execution: Execution) => void) {
  let execution = initialExecution(graph);
  let active: AbortController | undefined;

  function publish(next: Execution) {
    execution = next;
    onChange(execution);
  }

  // #region publish-step
  function update(id: string, step: StepState) {
    publish({
      ...execution,
      steps: { ...execution.steps, [id]: step },
      events: [...execution.events, { stepId: id, status: step.status, attempt: step.attempt }],
    });
  }
  // #endregion publish-step

  // #region execute-step
  async function execute(
    controller: AbortController,
    executor: ExecuteStep,
    step: { id: string; inputs: Readonly<Record<string, string>> },
  ) {
    const { id, inputs } = step;
    const attempt = execution.steps[id]!.attempt + 1;
    update(id, { status: 'running', attempt });
    try {
      controller.signal.throwIfAborted();
      const output = await executor({ stepId: id, attempt, inputs, signal: controller.signal });
      if (active !== controller) return;
      update(id, { status: 'completed', attempt, output });
    } catch (error) {
      if (active !== controller) return;
      update(id, {
        status: 'failed',
        attempt,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // #endregion execute-step

  // #region drain
  async function drain(controller: AbortController, executor: ExecuteStep) {
    while (active === controller) {
      const next = nextStep(graph, execution);
      if (!next) {
        active = undefined;
        const completed = Object.values(execution.steps).every(
          (step) => step.status === 'completed',
        );
        publish({ ...execution, status: completed ? 'completed' : 'failed' });
        return;
      }
      if (next.blocked) {
        update(next.id, { status: 'blocked', attempt: execution.steps[next.id]!.attempt });
      } else {
        await execute(controller, executor, next);
      }
    }
  }
  // #endregion drain

  function launch(next: Execution, executor: ExecuteStep) {
    const controller = new AbortController();
    active = controller;
    publish({ ...next, status: 'running' });
    return drain(controller, executor);
  }

  function start(executor: ExecuteStep) {
    if (active) return;
    return launch({ ...initialExecution(graph), runId: execution.runId + 1 }, executor);
  }

  // #region retry
  function retry(stepId: string, executor: ExecuteStep) {
    if (active || execution.status !== 'failed' || execution.steps[stepId]?.status !== 'failed') {
      return;
    }
    const steps = Object.fromEntries(
      Object.entries(execution.steps).map(([id, step]) => [
        id,
        id === stepId || step.status === 'blocked'
          ? { status: 'pending' as const, attempt: step.attempt }
          : step,
      ]),
    );
    return launch({ ...execution, steps }, executor);
  }
  // #endregion retry

  // #region cancel
  function cancel() {
    const controller = active;
    if (!controller) return;
    active = undefined;
    const steps = { ...execution.steps };
    const events = [...execution.events];
    for (const [id, step] of Object.entries(steps)) {
      if (step.status === 'running' || step.status === 'pending') {
        steps[id] = { ...step, status: 'cancelled' };
        events.push({ stepId: id, status: 'cancelled', attempt: step.attempt });
      }
    }
    publish({ ...execution, steps, events, status: 'cancelled' });
    controller.abort();
  }
  // #endregion cancel

  return { start, retry, cancel };
}
