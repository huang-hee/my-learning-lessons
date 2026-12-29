"""复查脚本：每处故障一个检查。服务没问题就安静返回，有问题就用 assert 报出来。

在练习目录运行：
uv run --project ../../lessons/stage-7/7-5-python-rag-deploy-deep-dive python recheck.py
"""

import asyncio

from desk import Desk
from lab import Lab


# region checks
async def loop_stays_free(lab: Lab) -> None:
    """查权限的时候，别的协程照样能运行。"""
    order: list[str] = []
    look_up = lab.directory.libraries_of

    def traced(user: str) -> frozenset[str]:
        try:
            return look_up(user)
        finally:
            order.append("权限查完")

    lab.directory.libraries_of = traced
    lab.directory.hold()
    asking = lab.ask()
    await asyncio.sleep(0)
    order.append("健康检查")
    lab.directory.release()
    await asyncio.wait([asking])
    assert order == ["健康检查", "权限查完"], f"先后顺序是 {order}"


async def slot_follows_call(lab: Lab) -> None:
    """等的人走了，没结束的模型调用仍占着名额。"""
    lab.model.hold()
    gone = [lab.ask() for _ in range(2)]
    await lab.until(lambda: lab.model.started == 2, "两个都开始了")
    for task in gone:
        task.cancel()
    await asyncio.wait(gone)
    for _ in range(5):
        lab.ask()
    await asyncio.sleep(0.5)
    if lab.model.started > 2:
        raise AssertionError("名额提前空出来了")


async def scope_before_cut(lab: Lab) -> None:
    """读得到的条款，不会被读不到的挤掉。"""
    if not lab.desk.find("北京住宿标准", frozenset({"travel"})):
        raise AssertionError("差旅库里有一条，没有找到")


# endregion checks

CHECKS = [loop_stays_free, slot_follows_call, scope_before_cut]


async def main() -> None:
    for check in CHECKS:
        async with Lab(Desk) as lab:
            try:
                await check(lab)
                print(f"✓ {check.__doc__}")
            except AssertionError as error:
                print(f"✗ {check.__doc__}\n    {error}")


if __name__ == "__main__":
    asyncio.run(main())
