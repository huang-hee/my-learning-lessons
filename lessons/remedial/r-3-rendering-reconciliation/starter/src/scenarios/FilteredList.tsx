import { useEffect, useState } from 'react';
import { countRender } from './renderLog.ts';

const TOOLS = ['search_web', 'read_file', 'write_file', 'run_shell', 'send_email'];

// region scene
// 场景 ⑤：在输入框里打一个字，FilteredList 渲染几次？
export function FilteredList() {
  countRender('FilteredList');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(TOOLS);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 场景故意这样写，R.3 课文讲它多出来的渲染
    setVisible(TOOLS.filter((tool) => tool.includes(query)));
  }, [query]);

  return (
    <div>
      <input
        aria-label="筛选工具"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ul>
        {visible.map((tool) => (
          <li key={tool}>{tool}</li>
        ))}
      </ul>
    </div>
  );
}
// endregion scene
