import { runAgent } from './agent.ts';
import { evidence, v1, v2 } from './templates.ts';

const [version, topic, question] = process.argv.slice(2);
const template = [v1, v2].find((item) => item.version === version);
if (!template || !topic || !question) {
  console.error('用法：npm run ask -- <模板版本> <业务主题> "<问句>"');
  process.exitCode = 1;
} else {
  const request = { topic, question, allowedLibraries: ['travel'] };
  console.log(JSON.stringify(runAgent(template, request, evidence), null, 2));
}
