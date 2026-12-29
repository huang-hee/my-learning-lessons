import type { Claim } from '../solution/src/types.ts';

// region trust
const fromFile = '{ "claims": [{ "claim": "断线不丢事件。", "status": "done" }, null] }';

// as 只是告诉编译器别查了，运行时什么也不发生
const plan = JSON.parse(fromFile) as { claims: Claim[] };
for (const [index, item] of plan.claims.entries()) {
  try {
    console.log(`第 ${index + 1} 条：${item.status}，依据 ${item.evidence.length} 条`);
  } catch (error) {
    console.log(`第 ${index + 1} 条：${error instanceof Error ? error.message : String(error)}`);
  }
}
// endregion trust
