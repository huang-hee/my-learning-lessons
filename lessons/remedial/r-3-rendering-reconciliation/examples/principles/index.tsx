import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { trace } from './trace.ts';

export { takeTrace } from './trace.ts';

// region batching
export function Batching() {
  trace('渲染');
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);

  return (
    <>
      <button onClick={() => (setA(a + 1), setB(b + 1))}>同一个事件里</button>
      <button onClick={() => setTimeout(() => (setA(10), setB(10)))}>定时器回调里</button>
      <button onClick={() => (flushSync(() => setA(20)), setB(20))}>用 flushSync 隔开</button>
    </>
  );
}
// endregion batching

// region batching-await
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function AwaitBatching() {
  trace('渲染');
  const [a, setA] = useState(0);
  const [b, setB] = useState(0);

  async function clickThenAwaitResolved() {
    setA(a + 1);
    await Promise.resolve();
    setB(b + 1);
    await Promise.resolve();
    setA(a + 2);
    await Promise.resolve();
    setB(b + 2);
  }

  async function clickThenAwaitTimer() {
    setA(a + 1);
    await wait(10);
    setB(b + 1);
  }

  return (
    <>
      <button onClick={() => void clickThenAwaitResolved()}>
        点击里 await 三次已完成的 Promise
      </button>
      <button onClick={() => void clickThenAwaitTimer()}>点击里 await 一个 10 毫秒的定时器</button>
      <button onClick={() => setTimeout(async () => (setA(30), await Promise.resolve(), setB(30)))}>
        定时器回调里 await 一次已完成的 Promise
      </button>
    </>
  );
}
// endregion batching-await

// region same-value
export function SameValue() {
  trace('渲染');
  const [user, setUser] = useState({ name: '小林' });

  return (
    <>
      <button onClick={() => setUser(user)}>传回同一个对象</button>
      <button onClick={() => setUser({ ...user })}>传一个内容相同的新对象</button>
    </>
  );
}
// endregion same-value

// region parent-child
function Child() {
  trace('Child 渲染');
  return <p>我没有任何 props</p>;
}

export function Parent() {
  const [count, setCount] = useState(0);
  return (
    <>
      <button onClick={() => setCount(count + 1)}>父组件 +1</button>
      <Child />
    </>
  );
}
// endregion parent-child

// region position
function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{`${label}：${count}`}</button>;
}

export function SamePosition({ flag }: { flag: boolean }) {
  return flag ? <Counter label="甲" /> : <Counter label="乙" />;
}

export function WrapperChanged({ flag }: { flag: boolean }) {
  return flag ? <Counter label="甲" /> : <div>{<Counter label="乙" />}</div>;
}

export function KeyChanged({ flag }: { flag: boolean }) {
  return <Counter key={flag ? '甲' : '乙'} label={flag ? '甲' : '乙'} />;
}
// endregion position

// region strict
export function Strict({ room }: { room: string }) {
  trace(`渲染 ${room}`);
  useEffect(() => {
    trace(`effect：连接 ${room}`);
    return () => trace(`清理：断开 ${room}`);
  }, [room]);
  return <p>{room}</p>;
}
// endregion strict
