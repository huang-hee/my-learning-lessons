import type { Request, Result, WorkbenchDeps } from './contract.ts';

export function executeFlow(request: Request, _deps: WorkbenchDeps): Result {
  void _deps;
  return {
    requestId: request.requestId,
    flow: request.flow,
    status: 'failed',
    output: 'TODO',
    trace: [{ component: 'gateway', action: 'accepted', requestId: request.requestId }],
  };
}
