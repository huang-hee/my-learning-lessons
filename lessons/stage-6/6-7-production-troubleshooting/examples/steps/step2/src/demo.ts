import { chooseAction, summarize, verify } from './index.ts';
import { createLab, type Scenario } from './lab.ts';

const scenarios: Scenario[] = ['rollout', 'deadline', 'stale-cache'];

for (const [index, scenario] of scenarios.entries()) {
  const lab = createLab(scenario);
  const before = lab.replay();
  console.log(`第 ${index + 1} 幕：${scenario}`);
  console.log('止血前指标', JSON.stringify(summarize(before)));
  for (const row of before) {
    console.log(row.requestId, row.sample, row.build, row.status, row.signal);
  }

  const action = chooseAction(before);
  console.log('处置', action ?? '继续取证');
  if (action) {
    lab.mitigate(action);
    const after = lab.replay();
    console.log('止血后指标', JSON.stringify(summarize(after)));
    console.log('复查', verify(action, after) ? '通过' : '仍需排查');
  }
}
