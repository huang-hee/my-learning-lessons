/* eslint-disable react-hooks/exhaustive-deps -- 题目故意漏写依赖，不让仓库的检查提示 */
import { useEffect, useState } from 'react';

// region question
export function Waiting() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setSeconds(seconds + 1), 1000);
    return () => clearInterval(id);
  }, []);

  return <p>已等待 {seconds} 秒</p>;
}
// endregion question
