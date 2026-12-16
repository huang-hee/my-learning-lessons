/** 示例页逐字播放的回复：一段典型的模型回答，包含标题、列表、表格、代码块和链接 */
export const DEMO_DOCUMENT = `## 给长列表页面做性能排查

页面一输入就卡，先别急着加 \`memo\`。按下面的顺序排查，**每一步都先量再改**。

### 第一步：确认是谁在渲染

1. 打开 React 开发者工具的 Profiler，勾选「记录每个组件为什么渲染」。
2. 在输入框里打几个字，停止录制。
3. 找出**渲染次数最多**、**耗时最长**的组件。

常见的几种原因：

- 状态放得太高：输入框的值放在页面组件里，整页跟着渲染
- 每次渲染都创建新的对象或函数，传给了子组件
- 列表的 \`key\` 用了数组下标，插入一项后整列重新挂载

### 第二步：对照下面的表决定改法

| 现象 | 原因 | 改法 |
| --- | --- | --- |
| 输入时整页都在渲染 | 状态放得太高 | 把状态移到输入框组件里 |
| 子组件 props 没变也渲染 | 父组件渲染带着子组件 | \`memo\` 加上稳定的 props |
| 列表很长，滚动掉帧 | DOM 节点太多 | 虚拟列表，见 1.12 |

### 第三步：改完再量一次

改动前后用同一个操作录制两次，对比提交次数和耗时：

\`\`\`tsx
import { Profiler } from 'react';

function onRender(id: string, phase: string, actualDuration: number) {
  console.log(id, phase, actualDuration.toFixed(1));
}

export function Page() {
  return (
    <Profiler id="list" onRender={onRender}>
      <MessageList />
    </Profiler>
  );
}
\`\`\`

数字取决于机器，**只比较同一台机器上的前后两次**。

### 延伸阅读

- [React 文档：Profiler](https://react.dev/reference/react/Profiler)
- [React 文档：memo](https://react.dev/reference/react/memo)
- 模型的回复里如果混进了 <img src="x" onerror="alert(1)"> 这样的 HTML，它会按文字显示，不会执行。

希望对你有帮助。`;
