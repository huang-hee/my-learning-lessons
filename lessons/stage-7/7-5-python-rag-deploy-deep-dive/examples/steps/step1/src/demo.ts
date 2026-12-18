import { reviewAnswer, selectQuestions, showPrompt } from './index.ts';
import { questions } from './questions.ts';

const queue = selectQuestions(questions, 'python', 3);
console.log('第一幕 · 从第 3 题练 Python：' + queue.map(({ id }) => id).join('、'));
const question = queue[0];
if (question) {
  const prompt = showPrompt(question);
  console.log('第二幕 · 先看证据：' + prompt.evidence);
  const review = reviewAnswer(question, {
    spoken: '等待取消了，我还没有说明线程会不会继续。',
    checked: { evidence: true, mechanism: false, boundary: false },
  });
  console.log('第三幕 · 回看原话：' + review.spoken);
  console.log('重答动作：' + review.recommendation);
}
