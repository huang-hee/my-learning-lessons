"""async with 和 async for：进入、离开、取下一个都可以 await。

运行：uv run python -m examples.async_with
"""

import asyncio
from contextlib import asynccontextmanager


# region async-with
@asynccontextmanager
async def connection():
    print("  await 连上数据库")
    await asyncio.sleep(0.01)
    try:
        yield "conn"
    finally:
        await asyncio.sleep(0.01)  # 普通的 @contextmanager 里不能 await
        print("  await 断开数据库")


async def rows():
    for number in (1, 2):
        await asyncio.sleep(0.01)
        yield number


async def main():
    async with connection():
        async for number in rows():
            print("  读到", number)
    try:
        with connection():
            pass
    except TypeError:
        print("  写成普通的 with：TypeError")


asyncio.run(main())  # 启动事件循环，3.9 细讲
# endregion async-with
