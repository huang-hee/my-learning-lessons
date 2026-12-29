// 在干净的进程里量：创建一批东西以后，四个指标各涨了多少
import { memoryUsage } from 'node:process';

const makers = {
  小对象: () => Array.from({ length: 1_000_000 }, (_, index) => ({ index })),
  Buffer: () => Buffer.alloc(64 * 1024 * 1024, 1),
};

const before = memoryUsage();
const kept = makers[process.argv[2]]();
const after = memoryUsage();
const grown = (key) => `${Math.round((after[key] - before[key]) / 1024 / 1024)} MB`;
console.log(
  JSON.stringify({
    heapUsed: grown('heapUsed'),
    external: grown('external'),
    arrayBuffers: grown('arrayBuffers'),
    留着: kept.length,
  }),
);
