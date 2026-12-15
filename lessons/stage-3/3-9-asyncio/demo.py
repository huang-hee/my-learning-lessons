"""3.9 示例：用本地服务器演示并发上限、超时与失败、整体取消。

pnpm lesson demo 3.9 运行参考答案；加 --mine 运行 workspace 里自己的代码。
左边的时间从每一幕开始算；「服务端」开头的行由本地服务器打印，能看到同一时刻有几个请求在进行。
"""

import asyncio
import importlib
import os
import sys
import threading
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from types import ModuleType

import httpx

from lesson_support import LocalServer, ServerEvent

LESSON_DIR = Path(__file__).resolve().parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()
SCENE_LIMIT = 10  # 每一幕最多运行的秒数，防止没有超时控制的代码一直卡住


class Timeline:
    """带时间戳打印；服务端在另一个线程里打印，所以加锁避免两行混在一起。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._start = time.perf_counter()

    def restart(self) -> None:
        self._start = time.perf_counter()

    def log(self, text: str) -> None:
        with self._lock:
            print(f"[{time.perf_counter() - self._start:5.2f}s] {text}", flush=True)

    def on_server_event(self, event: ServerEvent) -> None:
        label = {"start": "→ 收到", "finish": "✓ 响应", "disconnect": "✗ 断开"}[event.kind]
        status = f" {event.status}" if event.status is not None else ""
        bar = "■" * event.active
        self.log(f"服务端 {label} {event.path:<20}{status:<4} 进行中 {event.active} {bar}")


def load_fetcher() -> ModuleType:
    sys.path.insert(0, str(TARGET))
    try:
        return importlib.import_module("fetcher")
    finally:
        sys.path.remove(str(TARGET))


def decode(body: bytes) -> str:
    return body.decode()


def print_results(results: list[object], labels: list[str]) -> None:
    print("  结果（按输入顺序）：")
    for index, (label, result) in enumerate(zip(labels, results, strict=False), start=1):
        reason = getattr(result, "reason", None)
        if reason is None:
            print(f"    {index}. {label:<24} 成功 {getattr(result, 'status', '')}")
        else:
            print(f"    {index}. {label:<24} 失败 {reason}：{getattr(result, 'detail', '')}")


def path_of(url: str) -> str:
    parsed = httpx.URL(url)
    return parsed.raw_path.decode()


async def scene_concurrency(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient, timeline: Timeline
) -> None:
    print("\n① 并发上限：8 个请求，每个 0.2～0.5 秒，最多同时 3 个")
    print("  看「进行中」一列：始终不超过 3；前面的请求一结束，下一个马上补上。")
    delays = [500, 200, 400, 300, 200, 500, 300, 200]
    urls = [server.url(f"/delay/{delay}?n={index}") for index, delay in enumerate(delays, 1)]
    results = await fetcher.fetch_all(client, urls, decode, limit=3, timeout=2)
    timeline.log(f"fetch_all 返回，服务端同一时刻最多 {server.max_active} 个请求")
    print_results(results, [path_of(url) for url in urls])


async def scene_failures(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient, timeline: Timeline
) -> None:
    print("\n② 超时与失败：单个请求限时 1 秒")
    print("  一个一直不响应、一个返回 500、一个连接被服务端直接断开，其余请求不受影响。")
    urls = [
        server.url("/delay/200?n=1"),
        server.url("/hang"),
        server.url("/status/500"),
        server.url("/close"),
        server.url("/delay/300?n=5"),
    ]
    results = await fetcher.fetch_all(client, urls, decode, limit=5, timeout=1)
    timeline.log("fetch_all 返回")
    print_results(results, [path_of(url) for url in urls])


async def scene_cancel(
    fetcher: ModuleType, server: LocalServer, client: httpx.AsyncClient, timeline: Timeline
) -> None:
    print("\n③ 取消：6 个一直不响应的请求、最多同时 3 个，0.8 秒后取消整个 fetch_all")
    print("  正确的实现：进行中的 3 个请求马上断开，没开始的不会再发出，最后没有剩下的任务。")
    urls = [server.url(f"/hang?n={index}") for index in range(1, 7)]
    before = asyncio.all_tasks()
    task = asyncio.create_task(fetcher.fetch_all(client, urls, decode, limit=3, timeout=30))
    await asyncio.sleep(0.8)
    timeline.log("调用方：取消 fetch_all")
    task.cancel()
    try:
        await task
        timeline.log("调用方：fetch_all 正常返回了，取消被吞掉了")
    except asyncio.CancelledError:
        timeline.log("调用方：fetch_all 抛出了 CancelledError，取消传出来了")
    leftover = asyncio.all_tasks() - before - {asyncio.current_task()}
    timeline.log(f"调用方：fetch_all 留下没结束的任务 {len(leftover)} 个")
    await server.wait_until(lambda: server.active == 0, timeout=1)
    timeline.log(f"服务端：还在进行的请求 {server.active} 个")


type Scene = Callable[[ModuleType, LocalServer, httpx.AsyncClient, Timeline], Awaitable[None]]


async def main() -> None:
    print(f"运行 {TARGET} 里的 fetcher.py")
    fetcher = load_fetcher()
    timeline = Timeline()
    scenes: list[Scene] = [scene_concurrency, scene_failures, scene_cancel]
    async with httpx.AsyncClient(trust_env=False, timeout=30) as client:
        for scene in scenes:
            # 这里在 async 函数里用了同步的 with：启动和关闭服务器线程会阻塞事件循环，最多 5 秒。
            # 可以接受，因为这时两幕之间没有别的任务在跑；在服务里不能这样写
            with LocalServer(on_event=timeline.on_server_event) as server:
                timeline.restart()
                try:
                    async with asyncio.timeout(SCENE_LIMIT):
                        await scene(fetcher, server, client, timeline)
                except TimeoutError:
                    timeline.log(f"这一幕 {SCENE_LIMIT} 秒还没结束，已跳过：代码可能缺少超时控制")
    print("\n演示结束。")


if __name__ == "__main__":
    asyncio.run(main())
