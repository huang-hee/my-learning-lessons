const task = { status: 'running' };

function approve(current) {
  return { ...current, status: 'approved' };
}

const next = approve(task);
console.log(`核对中的任务被改成 ${next.status}`);
console.log(`批准的制度版本：${next.draft?.source.version}`);
