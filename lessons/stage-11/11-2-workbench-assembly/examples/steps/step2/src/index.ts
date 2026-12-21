import type { Request, Result, TraceEvent, WorkbenchDeps } from './contract.ts';

export function executeFlow(request: Request, deps: WorkbenchDeps): Result {
  const trace: TraceEvent[] = [
    { component: 'gateway', action: 'accepted', requestId: request.requestId },
  ];
  if (request.flow === 'chat') {
    const run = deps.gateway.startRun(request.requestId, request.input);
    trace.push({ component: 'agent', action: `run:${run.runId}`, requestId: request.requestId });
    return {
      requestId: request.requestId,
      flow: request.flow,
      status: 'completed',
      output: run.output,
      trace,
    };
  }
  if (request.flow === 'knowledge') {
    const hit = deps.knowledge.search(request.input);
    trace.push({
      component: 'knowledge',
      action: hit === undefined ? 'miss' : `citation:${hit.title}`,
      requestId: request.requestId,
    });
    if (hit === undefined)
      return {
        requestId: request.requestId,
        flow: request.flow,
        status: 'failed',
        output: 'no_evidence',
        trace,
      };
    return {
      requestId: request.requestId,
      flow: request.flow,
      status: 'completed',
      output: `${hit.title}: ${hit.quote}`,
      trace,
    };
  }
  return {
    requestId: request.requestId,
    flow: request.flow,
    status: 'failed',
    output: 'TODO',
    trace,
  };
}
