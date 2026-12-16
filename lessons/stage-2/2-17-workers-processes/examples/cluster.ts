// 集群：主进程开 4 个子进程，它们一起监听同一个端口，主进程把新连接轮流分给它们。
// 在课程目录 lessons/stage-2/2-17-workers-processes 下运行：node examples/cluster.ts

import cluster from 'node:cluster';
import { get, createServer } from 'node:http';

const PORT = 5405;

// region cluster
if (cluster.isPrimary) {
  const workers = Array.from({ length: 4 }, () => cluster.fork());
  await Promise.all(
    workers.map((worker) => new Promise((resolve) => worker.once('listening', resolve))),
  );
  const answeredBy: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    answeredBy.push(
      await new Promise<string>((resolve) => {
        // agent: false：每个请求一条新连接，集群按连接分配
        get({ host: '127.0.0.1', port: PORT, path: '/', agent: false }, (res) => {
          let body = '';
          res.on('data', (chunk: Buffer) => (body += chunk.toString()));
          res.on('end', () => resolve(body));
        });
      }),
    );
  }
  console.log(`主进程 ${process.pid}，8 个请求分别由这些进程处理：`);
  console.log(`   ${answeredBy.join(' ')}`);
  for (const worker of workers) worker.kill();
} else {
  createServer((_req, res) => res.end(String(process.pid))).listen(PORT, '127.0.0.1');
}
// endregion cluster
