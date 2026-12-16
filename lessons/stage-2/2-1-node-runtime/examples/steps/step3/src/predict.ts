// 判断 8 种操作各由谁执行。判题逐项对照；填完可以运行 examples/who-runs.ts 用实验核对。

// region runner
/**
 * - 'main'：在主线程上同步执行完才返回，执行期间别的 JavaScript 回调都得等
 * - 'threadpool'：交给 libuv 线程池里的一个线程，做完再把回调排回主线程
 * - 'os'：交给操作系统，数据到了由操作系统通知事件循环，不占用线程池
 */
export type Runner = 'main' | 'threadpool' | 'os';
// endregion runner

// region operations
export type Operation =
  | 'readFile' //       fs.readFile('profile.json', callback)
  | 'readFileSync' //   fs.readFileSync('profile.json')
  | 'pbkdf2' //         crypto.pbkdf2(password, salt, 600_000, 32, 'sha256', callback)
  | 'createHash' //     crypto.createHash('sha256').update(avatar).digest('hex')
  | 'dnsLookup' //      dns.lookup('api.example.com', callback)
  | 'socketData' //     socket.on('data', callback)：等一条已经建立的 TCP 连接上的下一块数据
  | 'jsonParse' //      JSON.parse(body)
  | 'gzip'; //          zlib.gzip(buffer, callback)
// endregion operations

// region predictions
export const predictions: Record<Operation, Runner | undefined> = {
  readFile: 'threadpool',
  readFileSync: 'main',
  pbkdf2: 'threadpool',
  createHash: 'main',
  dnsLookup: 'threadpool',
  socketData: 'os',
  jsonParse: 'main',
  gzip: 'threadpool',
};
// endregion predictions
