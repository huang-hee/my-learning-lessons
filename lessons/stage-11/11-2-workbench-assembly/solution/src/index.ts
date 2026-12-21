import type { Request, Result, TraceEvent, WorkbenchDeps } from './contract.ts';

function event(component: TraceEvent['component'], action: string, requestId: string): TraceEvent {
  return { component, action, requestId };
}

export function executeFlow(request: Request, deps: WorkbenchDeps): Result {
  const trace: TraceEvent[] = [event('gateway', 'accepted', request.requestId)];
  if (request.flow === 'chat') {
    const run = deps.gateway.startRun(request.requestId, request.input);
    trace.push(event('agent', `run:${run.runId}`, request.requestId));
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
    trace.push(
      event('knowledge', hit === undefined ? 'miss' : `citation:${hit.title}`, request.requestId),
    );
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
  if (request.flow === 'enterprise') {
    const approval = deps.enterprise.createApproval(request.requestId, request.input);
    deps.enterprise.sendWebhook(request.requestId, approval.approvalId);
    trace.push(event('enterprise', `approval:${approval.approvalId}`, request.requestId));
    trace.push(event('desktop', 'approval-sent', request.requestId));
    return {
      requestId: request.requestId,
      flow: request.flow,
      status: 'needs_approval',
      output: approval.approvalId,
      trace,
    };
  }
  return {
    requestId: request.requestId,
    flow: request.flow,
    status: 'failed',
    output: 'unsupported_flow',
    trace,
  };
}
