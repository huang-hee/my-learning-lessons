"""抓 20 个地址的三种做法：一个接一个、全部同时、最多同时 5 个。

用 asyncio.sleep 模拟网络等待，不发真实请求。模拟的服务端每个请求要 0.1 秒，
同一时刻最多接待 5 个请求，再多就返回 429（请求过多）。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.three_ways
"""

import asyncio
import time


class FakeServer:
    def __init__(self, capacity: int) -> None:
        self.capacity = capacity
        self.active = 0
        self.max_active = 0

    async def get(self, url: str) -> int:
        if self.active >= self.capacity:
            return 429
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        try:
            await asyncio.sleep(0.1)  # 等待网络：这段时间事件循环可以去做别的事
            return 200
        finally:
            self.active -= 1


URLS = [f"https://example.com/page/{index}" for index in range(20)]


# region sequential
async def one_by_one(server: FakeServer) -> list[int]:
    return [await server.get(url) for url in URLS]


# endregion sequential


# region all-at-once
async def all_at_once(server: FakeServer) -> list[int]:
    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(server.get(url)) for url in URLS]
    return [task.result() for task in tasks]


# endregion all-at-once


# region bounded
async def at_most(server: FakeServer, limit: int) -> list[int]:
    semaphore = asyncio.Semaphore(limit)

    async def get(url: str) -> int:
        async with semaphore:
            return await server.get(url)

    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(get(url)) for url in URLS]
    return [task.result() for task in tasks]


# endregion bounded


async def main() -> None:
    strategies = [
        ("一个接一个", one_by_one),
        ("全部同时", all_at_once),
        ("最多同时 5 个", lambda server: at_most(server, 5)),
    ]
    for name, strategy in strategies:
        server = FakeServer(capacity=5)
        started = time.perf_counter()
        statuses = await strategy(server)
        elapsed = time.perf_counter() - started
        print(
            f"{name}：用时 {elapsed:.2f} 秒，服务端同时处理最多 {server.max_active} 个，"
            f"成功 {statuses.count(200)} 个，被拒绝 {statuses.count(429)} 个"
        )


if __name__ == "__main__":
    asyncio.run(main())
