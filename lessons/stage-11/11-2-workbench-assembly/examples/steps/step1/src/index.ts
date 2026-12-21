import type { Request, Result, WorkbenchDeps } from './contract.ts';

export function executeFlow(request: Request, _deps: WorkbenchDeps): Result {
  if (request.flow === 'chat') {
    const run = _deps.gateway.startRun(request.requestId, request.input);
    return {
      requestId: request.requestId,
      flow: request.flow,
      status: 'completed',
      output: run.output,
      trace: [
        { component: 'gateway', action: 'accepted', requestId: request.requestId },
        { component: 'agent', action: `run:${run.runId}`, requestId: request.requestId },
      ],
    };
  }
  return {
    requestId: request.requestId,
    flow: request.flow,
    status: 'failed',
    output: 'TODO',
    trace: [{ component: 'gateway', action: 'accepted', requestId: request.requestId }],
  };
}
