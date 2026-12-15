"""三个任务里有一个失败：TaskGroup 取消其余任务；gather 和 Promise.all 一样，其余任务继续跑。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.one_fails
对照的 JavaScript 版本：node examples/one_fails.mjs
"""

import asyncio
import time


class Clock:
    """打印时带上从 restart 起经过的秒数。"""

    def __init__(self) -> None:
        self.restart()

    def restart(self) -> None:
        self._start = time.perf_counter()

    def log(self, text: str) -> None:
        print(f"[{time.perf_counter() - self._start:.2f}s] {text}")


clock = Clock()
log = clock.log


# region job
async def job(name: str, seconds: float, fail: bool = False) -> str:
    try:
        await asyncio.sleep(seconds)
        if fail:
            raise ValueError(f"{name} 出错")
        log(f"{name}：完成")
        return name
    except asyncio.CancelledError:
        log(f"{name}：被取消")
        raise  # 清理完要把取消继续传出去


# endregion job


# region task-group
async def with_task_group() -> None:
    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(job("A", 0.1))
            group.create_task(job("B", 0.05, fail=True))
            group.create_task(job("C", 0.2))
    except* ValueError as errors:
        log(f"TaskGroup 抛出 ExceptionGroup，里面是：{errors.exceptions}")


# endregion task-group


# region gather
async def with_gather() -> None:
    try:
        await asyncio.gather(job("A", 0.1), job("B", 0.05, fail=True), job("C", 0.2))
    except ValueError as error:
        log(f"gather 抛出：{error!r}，但 A 和 C 没有被取消")
    await asyncio.sleep(0.3)  # 多等一会儿，看 A 和 C 是否还在跑


# endregion gather


async def main() -> None:
    print("① TaskGroup")
    clock.restart()
    await with_task_group()
    print("② gather")
    clock.restart()
    await with_gather()


if __name__ == "__main__":
    asyncio.run(main())
