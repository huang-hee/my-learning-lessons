type Task =
  | { status: 'running' }
  | { status: 'awaiting'; version: number }
  | { status: 'approved'; version: number };

function label(task: Task): string {
  switch (task.status) {
    case 'running':
      return '核对中';
    case 'approved':
      return `已批准 v${task.version}`;
    default: {
      const missed: never = task;
      return `漏了：${JSON.stringify(missed)}`;
    }
  }
}

const task = JSON.parse('{"status":"awaiting","version":2}') as Task;
console.log(label(task));
