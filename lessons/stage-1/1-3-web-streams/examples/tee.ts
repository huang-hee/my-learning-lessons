// tee 的代价：一个分支读得快、另一个不读，没读的那一份全积在内存里。
// 在课程目录 lessons/stage-1/1-3-web-streams 下运行：node examples/tee.ts

// region tee
let pulls = 0;
const source = new ReadableStream<string>({
  pull(controller) {
    pulls += 1;
    controller.enqueue(`第 ${pulls} 片`);
    if (pulls === 1000) controller.close();
  },
});

const [fast, slow] = source.tee();

let fastCount = 0;
for await (const chunk of fast) {
  void chunk;
  fastCount += 1;
}
console.log(`fast 分支读完了 ${fastCount} 片，上游被拉取 ${pulls} 次；slow 分支一片都没读`);

const pullsBefore = pulls;
let slowCount = 0;
for await (const chunk of slow) {
  void chunk;
  slowCount += 1;
}
console.log(
  `slow 分支接着读出 ${slowCount} 片，上游又被拉取 ${pulls - pullsBefore} 次：这些都是一直积在它队列里的`,
);
// endregion tee
