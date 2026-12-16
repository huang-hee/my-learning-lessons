import { useState } from 'react';

// region question
export function Counter() {
  const [count, setCount] = useState(0);

  function handleClick() {
    setCount(count + 1);
    setCount(count + 1);
    setCount((current) => current + 1);
  }

  return <button onClick={handleClick}>{count}</button>;
}
// endregion question
