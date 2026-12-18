"""对比一个子任务出错时，独立任务和 TaskGroup 中另一个任务的命运。"""

import asyncio


async def fail(ready: asyncio.Event) -> None:
    await ready.wait()
    raise ValueError("会话 A 的模型响应出错")


async def sibling(ready: asyncio.Event, finish: asyncio.Event) -> None:
    ready.set()
    try:
        await finish.wait()
        print("会话 B：正常结束")
    except asyncio.CancelledError:
        print("会话 B：收到取消")
        raise


# region 任务归属
async def independent() -> None:
    print("第 1 幕　独立任务")
    ready, finish = asyncio.Event(), asyncio.Event()
    task_a = asyncio.create_task(fail(ready))
    task_b = asyncio.create_task(sibling(ready, finish))
    try:
        await task_a
    except ValueError as error:
        print(error)
    finish.set()
    await task_b


async def grouped() -> None:
    print("第 2 幕　同一个 TaskGroup")
    ready, finish = asyncio.Event(), asyncio.Event()
    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(fail(ready))
            group.create_task(sibling(ready, finish))
    except* ValueError as errors:
        print(errors.exceptions[0])


# endregion 任务归属


async def main() -> None:
    await independent()
    await grouped()


if __name__ == "__main__":
    asyncio.run(main())
