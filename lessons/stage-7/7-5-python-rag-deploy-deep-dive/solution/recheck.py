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
    lab.directory.hold()
    lab.ask()
    await lab.until(lambda: lab.directory.started == 1, "开始查权限")
    # 能走到这一行，说明轮到别的协程了；这时查权限应该还没有结束
    assert lab.directory.running == 1, "查权限结束了，别的协程才有机会运行"


async def slot_follows_call(lab: Lab) -> None:
    """等的人走了，没结束的模型调用仍占着名额。"""
    lab.model.hold()
    first, second = lab.ask(), lab.ask()
    await lab.until(lambda: lab.model.running == 2, "两个调用都到了模型那边")
    first.cancel()
    second.cancel()
    lab.ask()
    await lab.settle()
    assert lab.model.running == 2, f"模型那边有 {lab.model.running} 个同时在跑，约定最多 2 个"
    lab.model.release()
    await lab.until(lambda: lab.model.started == 3, "前面的结束以后，轮到第三个")


async def scope_before_cut(lab: Lab) -> None:
    """读得到的条款，不会被读不到的挤掉。"""
    answer = await lab.desk.answer("lin", "北京住宿标准")
    refs = [clause.ref for clause in answer.sources]
    assert refs == ["travel/expense-policy@2"], f"lin 的出处是 {refs}"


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
