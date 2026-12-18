import { createExecution } from '../solution/src/execution.ts';
import { graph, labels, localExecutor } from '../solution/src/workflow.ts';

// #region replay
let cursor = 0;
const runner = createExecution(graph, (execution) => {
  for (const event of execution.events.slice(cursor)) {
    const label = labels[event.stepId as keyof typeof labels];
    console.log(`#${execution.runId} ${label} ${event.status}（尝试 ${event.attempt}）`);
  }
  cursor = execution.events.length;
  if (execution.status === 'failed') console.log('整轮失败，可以重试住宿核对');
  if (execution.status === 'completed') console.log(execution.steps['draft']?.output);
});

const execute = localExecutor('failure');
await runner.start(execute);
await runner.retry('lodging', execute);
// #endregion replay
