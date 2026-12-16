// react-hooks 的 ESLint 规则（含 React Compiler 派生的那一组）对几段代码各报什么。
// 在课程目录 lessons/remedial/r-7-react-profiling 下运行：node examples/compiler-lint.mjs
// 代码片段写在字符串里，不会被仓库的 lint 检查；这里单独用插件的 recommended-latest 规则集检查它们。

import { ESLint } from 'eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: [
    { files: ['**/*.tsx'], languageOptions: { parser: tseslint.parser } },
    { files: ['**/*.tsx'], ...reactHooks.configs.flat['recommended-latest'] },
  ],
});

// region snippets
const snippets = {
  '① useCallback 依赖为空，却读了 sessions': `
    const select = useCallback((id) => {
      setSessions(sessions.map((s) => (s.id === id ? { ...s, unread: 0 } : s)));
    }, []);
    return <List sessions={sessions} onSelect={select} />;`,
  '② useCallback 依赖写了 sessions，每次选中都换新函数': `
    const select = useCallback((id) => {
      setSessions(sessions.map((s) => (s.id === id ? { ...s, unread: 0 } : s)));
    }, [sessions]);
    return <List sessions={sessions} onSelect={select} />;`,
  '③ 在组件里调用 memo，用在 map 里': `
    const Row = memo(SessionRow);
    return <ul>{sessions.map((s) => <Row key={s.id} session={s} />)}</ul>;`,
  '④ 在组件里调用 memo，直接用': `
    const Row = memo(SessionRow);
    return <Row session={sessions[0]} />;`,
  '⑤ 渲染时读当前时间': `
    return <List sessions={sessions} now={Date.now()} />;`,
  '⑥ 用 ref 在渲染时数渲染次数': `
    const renders = useRef(0);
    renders.current += 1;
    return <List sessions={sessions} />;`,
};
// endregion snippets

/** 把片段放进同一个组件里：组件开头的 state 对每个片段都一样 */
function wrap(body) {
  return `import { memo, useCallback, useRef, useState } from 'react';
import { List, SessionRow } from './parts';
export function Page({ initial }) {
  const [sessions, setSessions] = useState(initial);
  ${body.trim()}
}`;
}

for (const [title, body] of Object.entries(snippets)) {
  const [result] = await eslint.lintText(wrap(body), { filePath: 'Page.tsx' });
  // 同一条规则在同一段代码里可能报好几处，只留第一处
  const seen = new Set();
  const messages = result.messages.filter((m) => !seen.has(m.ruleId) && seen.add(m.ruleId));
  console.log(title);
  if (messages.length === 0) console.log('   （没有报告）');
  for (const m of messages) {
    const level = m.severity === 2 ? '错误' : '警告';
    console.log(`   ${level} ${m.ruleId}：${m.message.split('\n')[0].replace(/^Error: /, '')}`);
  }
}
