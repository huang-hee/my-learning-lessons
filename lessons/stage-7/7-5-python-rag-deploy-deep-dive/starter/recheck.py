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


async def slot_follows_call(lab: Lab) -> None:
    """等的人走了，没结束的模型调用仍占着名额。"""


async def scope_before_cut(lab: Lab) -> None:
    """读得到的条款，不会被读不到的挤掉。"""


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
