import asyncio
import time

import anyio.to_thread
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

# region routes
app = FastAPI()


@app.get("/on-loop")
async def on_loop() -> None:
    time.sleep(0.3)


@app.get("/in-pool")
def in_pool() -> None:
    time.sleep(0.3)


@app.get("/health-def")
def health_def() -> None: ...


@app.get("/health-async")
async def health_async() -> None: ...


# endregion routes


# region own-limiter
devices = anyio.CapacityLimiter(5)


@app.get("/own-limiter")
async def own_limiter() -> None:
    await anyio.to_thread.run_sync(time.sleep, 0.3, limiter=devices)


# endregion own-limiter


# region measure
async def burst(client: AsyncClient, path: str, count: int) -> float:
    """同时发 count 个请求，返回全部完成的用时。"""
    start = time.perf_counter()
    await asyncio.gather(*(client.get(path) for _ in range(count)))
    return time.perf_counter() - start


async def health_during(client: AsyncClient, busy: str, health: str) -> float:
    """先发 80 个慢请求，再看健康检查要等多久。"""
    slow = asyncio.create_task(burst(client, busy, 80))
    await asyncio.sleep(0.05)
    waited = await burst(client, health, 1)
    await slow
    return waited


# endregion measure


async def main() -> None:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://lesson", timeout=None) as client:
        print("① 每个请求阻塞 0.3 秒，同时发 N 个")
        print(f"async def，5 个：{await burst(client, '/on-loop', 5):.1f} 秒")
        for count in (5, 40, 41, 81):
            print(f"def，{count} 个：{await burst(client, '/in-pool', count):.1f} 秒")

        print("② 80 个慢请求在途时，健康检查等了多久")
        cases = (
            ("def 占满线程池，健康检查写成 def", "/in-pool", "/health-def"),
            ("def 占满线程池，健康检查写成 async def", "/in-pool", "/health-async"),
            ("慢请求用自己的名额，健康检查写成 def", "/own-limiter", "/health-def"),
        )
        for label, busy, health in cases:
            print(f"{label}：{await health_during(client, busy, health):.1f} 秒")

        # region resize
        limiter = anyio.to_thread.current_default_thread_limiter()
        print(f"③ 默认名额 {limiter.total_tokens:.0f}，改成 100")
        limiter.total_tokens = 100
        # endregion resize
        print(f"def，81 个：{await burst(client, '/in-pool', 81):.1f} 秒")


if __name__ == "__main__":
    asyncio.run(main())
