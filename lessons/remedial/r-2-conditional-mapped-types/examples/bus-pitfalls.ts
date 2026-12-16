// 事件总线运行时的两个坑：分发途中改订阅列表、通配前缀没带点。
// 在课程目录下运行：node examples/bus-pitfalls.ts

type Event = { type: string };
type Handler = (event: Event) => void;

// region splice
/** 用数组存回调，取消订阅时原地 splice，分发时直接遍历这个数组 */
function createArrayBus() {
  const handlers: Handler[] = [];
  const on = (handler: Handler) => {
    handlers.push(handler);
    return () => {
      const index = handlers.indexOf(handler);
      if (index !== -1) handlers.splice(index, 1);
    };
  };
  const once = (handler: Handler) => {
    const off = on((event) => {
      off();
      handler(event);
    });
    return off;
  };
  const emit = (event: Event) => {
    handlers.forEach((handler) => handler(event));
  };
  return { on, once, emit };
}

const bus = createArrayBus();
const calls: string[] = [];
bus.once(() => calls.push('once'));
bus.on(() => calls.push('on'));
bus.emit({ type: 'message.delta' });
console.log('① 第一次 emit，被调用的回调：', calls.join('、'));
// endregion splice

// region prefix
const startsWithoutDot = (pattern: string, type: string) => type.startsWith(pattern.slice(0, -2));
const startsWithDot = (pattern: string, type: string) => type.startsWith(pattern.slice(0, -1));

for (const type of ['tool.requested', 'tools.listed']) {
  console.log(
    `② 'tool.*' 匹配 '${type}'？去掉 '.*'：${startsWithoutDot('tool.*', type)}，去掉 '*'：${startsWithDot('tool.*', type)}`,
  );
}
// endregion prefix
