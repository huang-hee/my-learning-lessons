"""两路调研写同一个字段会丢一份；各自返回，由一处合并就不会。不请求模型。"""

import asyncio

FOUND = {"handbook": "附行程单", "faq": "电子件可传原件"}
SECONDS = {"handbook": 0.02, "faq": 0.01}


# region shared
async def write_to_shared(state: dict[str, list[str]], source: str) -> None:
    notes = state["notes"]  # 读
    await asyncio.sleep(SECONDS[source])  # 等的时候，另一路也读到了同一份旧值
    state["notes"] = [*notes, FOUND[source]]  # 写，盖掉了另一路


# endregion shared


# region returned
async def give_back(source: str) -> str:
    await asyncio.sleep(SECONDS[source])
    return FOUND[source]


# endregion returned


async def main() -> None:
    state: dict[str, list[str]] = {"notes": []}
    async with asyncio.TaskGroup() as group:
        for source in FOUND:
            group.create_task(write_to_shared(state, source))
    print(f"都写 state['notes']：{state['notes']}")

    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(give_back(source)) for source in FOUND]
    print(f"各自返回再合并：    {[task.result() for task in tasks]}")


if __name__ == "__main__":
    asyncio.run(main())
