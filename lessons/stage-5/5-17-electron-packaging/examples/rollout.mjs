import { bucketOf } from '../solution/src/update.ts';

// #region rollout
const devices = Array.from({ length: 1000 }, (_, index) => `device-${index}`);
const chosen = (version, rollout) =>
  new Set(devices.filter((device) => bucketOf(device, version) < rollout));

const first = chosen('1.10.0', 10);
const wider = chosen('1.10.0', 30);
console.log('放 10%：', first.size, '台');
console.log('放 30%：', wider.size, '台，包含先前那批', first.isSubsetOf(wider));
console.log('放  0%：', chosen('1.10.0', 0).size, '台');

const nextVersion = chosen('1.11.0', 10);
console.log(
  '下一版也放 10%：',
  nextVersion.size,
  '台，两次都轮到',
  first.intersection(nextVersion).size,
  '台',
);

// 每次检查都重新抽签：一小时查一次，一天之后
const reached = new Set();
for (let hour = 0; hour < 24; hour += 1) {
  for (const device of devices) if (Math.random() < 0.1) reached.add(device);
}
console.log('每次重新抽 10%，一天后超过八成的设备都拿到了：', reached.size > 800);
// #endregion rollout
