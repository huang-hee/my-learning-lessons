"""一路失败之后，另一路怎么样了：gather 和 TaskGroup 对比。不请求模型。"""

import asyncio


async def research(source: str) -> str:
    try:
        await asyncio.sleep(0.01 if source == "faq" else 0.05)
        if source == "faq":
            raise OSError("问答库读不出来")
        print("    手册还在查，查完了")
        return source
    finally:
        if source == "handbook":
            print("    手册的连接关掉了")


# region gather
async def with_gather() -> None:
    try:
        await asyncio.gather(research("handbook"), research("faq"))
    except OSError as error:
        print(f"  收到错误：{error}")


# endregion gather


# region task-group
async def with_task_group() -> None:
    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(research("handbook"))
            group.create_task(research("faq"))
    except* OSError as errors:
        print(f"  收到错误：{errors.exceptions[0]}")


# endregion task-group


async def main() -> None:
    for title, run in (("gather", with_gather), ("TaskGroup", with_task_group)):
        print(title)
        await run()
        await asyncio.sleep(0.1)  # 假装服务还在处理别的请求


if __name__ == "__main__":
    asyncio.run(main())
