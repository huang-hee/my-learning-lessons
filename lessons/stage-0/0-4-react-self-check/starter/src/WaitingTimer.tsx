import { useEffect, useState } from 'react';

// 练习 2：显示等了模型多久。数字停在 1，组件卸载后计时器还在跑
export function WaitingTimer() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    setInterval(() => setSeconds(seconds + 1), 1000);
  }, []);

  return <p>已等待 {seconds} 秒</p>;
}
