"""被取消时，清理代码里还要 await：直接等、用 shield 等、限时等。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：
    uv run python -m examples.cleanup
"""

import asyncio
import time

started = time.perf_counter()


def log(text: str) -> None:
    print(f"[{time.perf_counter() - started:.2f}s] {text}")


# region save
async def save() -> None:
    try:
        await asyncio.sleep(0.2)  # 模拟写数据库
        log("save：写完了")
    except asyncio.CancelledError:
        log("save：被打断，没写完")
        raise


# endregion save


# region plain
async def plain() -> None:
    try:
        await asyncio.sleep(10)
    finally:
        await save()


# endregion plain


# region shielded
async def shielded() -> None:
    try:
        await asyncio.sleep(10)
    finally:
        saving = asyncio.create_task(save())  # 自己拿着引用
        try:
            await asyncio.shield(saving)
        except asyncio.CancelledError:
            log("shielded：又被取消了一次，等保存做完再走")
            await saving
            raise


# endregion shielded


# region cancel
async def cancel(task: asyncio.Task[None], times: int) -> None:
    await asyncio.sleep(0.05)
    for _ in range(times):
        task.cancel()
        await asyncio.sleep(0.05)
    await asyncio.wait({task})
    log(f"任务结束，cancelled() = {task.cancelled()}")


# endregion cancel


# region limited
async def close_connection() -> None:
    await asyncio.sleep(10)  # 对方一直不回应


async def limited() -> None:
    try:
        await asyncio.sleep(10)
    finally:
        try:
            async with asyncio.timeout(0.2):
                await close_connection()
        except TimeoutError:
            log("limited：关闭连接超时，放弃")


# endregion limited


async def main() -> None:
    global started
    for title, job, times in (
        ("① 清理里直接 await，取消一次", plain, 1),
        ("② 清理里直接 await，取消两次", plain, 2),
        ("③ 用 shield 等，取消两次", shielded, 2),
        ("④ 清理本身限时", limited, 1),
    ):
        print(title)
        started = time.perf_counter()
        await cancel(asyncio.create_task(job()), times)


if __name__ == "__main__":
    asyncio.run(main())
