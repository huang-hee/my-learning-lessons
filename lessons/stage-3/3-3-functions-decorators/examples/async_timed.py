"""装饰 async def 函数：包装函数自己也写成 async def，在里面 await 原函数。

运行：uv run python -m examples.async_timed
"""

import asyncio
import functools
import time


# region async-timed
def timed_async(report):
    def decorate(func):
        @functools.wraps(func)
        async def wrapper(*args, **kwargs):
            start = time.perf_counter()
            try:
                return await func(*args, **kwargs)
            finally:
                report(func.__name__, time.perf_counter() - start)

        return wrapper

    return decorate


@timed_async(lambda name, seconds: print(f"  report：{name} 用时 {seconds:.1f} 秒"))
async def ask_model(prompt):
    await asyncio.sleep(0.2)  # 模拟等模型回复 0.2 秒
    return "回复"


# endregion async-timed


async def main():
    reply = await ask_model("你好")
    print(f"  拿到 {reply!r}")


asyncio.run(main())
