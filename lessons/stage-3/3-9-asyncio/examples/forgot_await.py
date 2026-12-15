"""忘了 await：协程不会执行，Python 只在协程对象被回收时打印一条 RuntimeWarning。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.forgot_await
对照的 JavaScript 版本：node examples/forgot_await.mjs
"""

import asyncio

saved: list[str] = []


# region forgot
async def save(note: str) -> None:
    await asyncio.sleep(0.01)  # 假装在写数据库
    saved.append(note)


async def main() -> None:
    save("第一条")  # 忘了 await：只创建了协程对象，没有执行
    await save("第二条")
    await asyncio.sleep(0.1)
    print(f"保存下来的：{saved}")


# endregion forgot

if __name__ == "__main__":
    asyncio.run(main())
