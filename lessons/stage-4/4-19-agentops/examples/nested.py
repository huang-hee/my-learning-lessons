"""两个查询同时进行：把「当前步骤」放在全局变量里，和放在 ContextVar 里。"""

import asyncio
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

# region global
current_name = "无"


@contextmanager
def global_step(name: str) -> Iterator[None]:
    global current_name
    parent, current_name = current_name, name
    print(f"  {name} 的上级是 {parent}")
    try:
        yield
    finally:
        current_name = parent


# endregion global

# region context
current: ContextVar[str] = ContextVar("current", default="无")


@contextmanager
def context_step(name: str) -> Iterator[None]:
    print(f"  {name} 的上级是 {current.get()}")
    token = current.set(name)
    try:
        yield
    finally:
        current.reset(token)


# endregion context


# region parallel
async def look_up(step, city: str, seconds: float) -> None:  # type: ignore[no-untyped-def]
    with step(f"查{city}"):
        await asyncio.sleep(seconds)
        with step(f"查{city}的请求"):
            await asyncio.sleep(seconds)


async def main() -> None:
    for title, step in (("全局变量", global_step), ("ContextVar", context_step)):
        print(title)
        with step("任务"):
            async with asyncio.TaskGroup() as group:
                group.create_task(look_up(step, "上海", 0.03))
                group.create_task(look_up(step, "北京", 0.02))


# endregion parallel


# region threads
async def threads() -> None:
    print("换到线程里")
    loop = asyncio.get_running_loop()
    with context_step("任务"):
        await asyncio.to_thread(lambda: print(f"  to_thread：{current.get()}"))
        await loop.run_in_executor(None, lambda: print(f"  run_in_executor：{current.get()}"))


# endregion threads


if __name__ == "__main__":
    asyncio.run(main())
    asyncio.run(threads())
