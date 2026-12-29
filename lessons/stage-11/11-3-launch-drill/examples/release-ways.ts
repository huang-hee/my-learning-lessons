// 同一个坏版本，用三种发布方式，各伤到多少会话
import { call } from '../solution/src/lab/http.ts';
import { createLab } from '../solution/src/lab/lab.ts';

const lab = await createLab({ stable: 'v1', candidate: 'v2' });
try {
  await lab.start('v2');
  await lab.waitReady('v2', 5000);
  lab.inject('v2', 'errors');
  // region compare
  const ways = [
    ['蓝绿，一次全切', 100],
    ['滚动，三个实例先换一个', 33],
    ['金丝雀，先放 10%', 10],
  ] as const;
  for (const [way, percent] of ways) {
    lab.setPercent(percent);
    const replies = await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        call(`${lab.url}/v1/replies`, { method: 'POST', session: `s-${index}` }),
      ),
    );
    const failed = replies.filter((reply) => !reply.completed).length;
    console.log(`${way}：100 个会话里 ${failed} 个出错`);
  }
  // endregion compare
} finally {
  await lab.close();
}
