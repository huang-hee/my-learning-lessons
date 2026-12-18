"""timed 是给普通函数写的，用在 async def 上量不到真正的耗时。

运行：uv run python -m examples.async_trap
"""

import asyncio

from solution.decorators import timed


# region trap
@timed(lambda name, seconds: print(f"  report：{name} 用时 {seconds:.3f} 秒"))
async def ask_model(prompt):
    await asyncio.sleep(0.2)  # 模拟等模型回复 0.2 秒
    return "回复"


async def main():
    reply = await ask_model("你好")
    print(f"  拿到 {reply!r}")


asyncio.run(main())
# endregion trap
