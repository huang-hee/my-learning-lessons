"""事件循环由 asyncio.run 启动，也由它关闭：main 返回时，还没结束的任务会被取消。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.event_loop
对照的 JavaScript 版本：node examples/event_loop.mjs
"""

import asyncio
import time

started = time.perf_counter()


def log(text: str) -> None:
    print(f"[{time.perf_counter() - started:.2f}s] {text}")


# region run
async def background() -> None:
    try:
        await asyncio.sleep(0.2)
        log("后台任务：完成")
    finally:
        log("后台任务：结束（正常完成或被取消都会走到这里）")


async def main() -> None:
    log("main：开始，创建后台任务，不等它")
    asyncio.create_task(background())  # 故意不等它
    await asyncio.sleep(0.05)
    log("main：返回")


if __name__ == "__main__":
    log("调用 asyncio.run 之前：还没有事件循环")
    asyncio.run(main())
    log("asyncio.run 返回：事件循环已关闭")
# endregion run
