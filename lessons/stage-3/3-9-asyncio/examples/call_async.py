"""调用 async 函数时发生了什么：Python 只得到一个协程对象，函数体要等 await 或 create_task 才执行。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.call_async
对照的 JavaScript 版本：node examples/call_async.mjs
"""

import asyncio


# region greet
async def greet(name: str) -> str:
    print(f"   greet({name!r}) 开始执行")
    await asyncio.sleep(0.1)
    print(f"   greet({name!r}) 执行完毕")
    return f"你好，{name}"


# endregion greet


async def main() -> None:
    # region call
    print("1. 调用 greet('A')")
    coroutine = greet("A")
    print(f"   拿到的是 {type(coroutine).__name__}，函数体一行都没执行")

    print("2. await 这个协程")
    result = await coroutine
    print(f"   结果：{result}")
    # endregion call

    # region create-task
    print("3. 用 create_task 把 greet('B') 交给事件循环")
    task = asyncio.create_task(greet("B"))
    print("   create_task 已经返回，greet('B') 还没开始")

    print("4. 当前代码遇到 await，让出控制权")
    await asyncio.sleep(0)
    print("   让出之后，事件循环才开始执行 greet('B')")

    print(f"5. 等它结束，结果：{await task}")
    # endregion create-task


if __name__ == "__main__":
    asyncio.run(main())
