import { useEffect, useState } from 'react';

// 练习 2：显示等了模型多久，每秒加 1；组件卸载时停掉计时器
export function WaitingTimer() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setSeconds((current) => current + 1), 1000);
    return () => clearInterval(id);
  }, []);

  return <p>已等待 {seconds} 秒</p>;
}
