# 重启不丢任务的本地队列

命令行里记下要做的事，关掉再开还在，写到一半断电也不会全丢。

运行 `npm run demo`，看到「队列已就绪」。

## 它能做到什么

- 50 个任务做完 20 个就重启，剩下 30 个都还在：`node verify/restart-queue.ts`
- 写到一半断电，前面 2 个任务不受影响：`node verify/broken-tail.ts`
- 同一个任务重启后再放一次，不会收第二份：`node verify/duplicate.ts`

不想运行就打开 [离线材料](docs/offline.html)。为什么用只追加的日志，见 [取舍记录](docs/decisions/0001-storage.md)。

## 哪些是我做的

`queue.ts` 的追加写、重放和断电恢复。录制离线材料的 `tools/record.ts` 来自「全栈 Agent 工程师教程」7.1。

## 还没有验证

两个进程同时打开一个文件会互相看不到。

## 放进容器

镜像里的工作目录是 `/home/node/app`，介绍页的地址写成 https://demo.example.com/home/index 这样。
