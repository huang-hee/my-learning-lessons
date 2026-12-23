"""一批调用：只读的同时执行，有副作用的逐个执行，结果都按 ID 对应。"""

import asyncio
import json
import time

START = time.perf_counter()


def log(text: str) -> None:
    print(f"[{time.perf_counter() - START:.1f}s] {text}")


async def get_weather(city: str) -> dict[str, object]:
    await asyncio.sleep({"上海": 0.3, "北京": 0.1}[city])
    log(f"查完{city}")
    return {"city": city}


async def create_order(item: str) -> dict[str, object]:
    await asyncio.sleep(0.1)
    if item == "已下架的杯子":
        raise RuntimeError("商品已下架")
    log(f"下单{item}")
    return {"ordered": item}


# region run-batch
TOOLS = {"get_weather": get_weather, "create_order": create_order}
READ_ONLY = {"get_weather"}

type Call = tuple[str, str, dict[str, str]]


async def run_one(call: Call) -> tuple[str, dict[str, object]]:
    call_id, name, arguments = call
    try:
        return call_id, await TOOLS[name](**arguments)
    except Exception:
        return call_id, {"error": {"code": "tool_failed", "message": f"{name} 执行失败"}}


async def run_batch(calls: list[Call]) -> dict[str, dict[str, object]]:
    reads = [call for call in calls if call[1] in READ_ONLY]
    writes = [call for call in calls if call[1] not in READ_ONLY]

    results = dict(await asyncio.gather(*(run_one(call) for call in reads)))
    failed = False
    for call in writes:
        if failed:
            message = "前一个操作失败，这一个没有执行。"
            results[call[0]] = {"error": {"code": "not_executed", "message": message}}
            continue
        call_id, result = await run_one(call)
        results[call_id] = result
        failed = "error" in result
    return {call[0]: results[call[0]] for call in calls}


# endregion run-batch


async def main() -> None:
    calls: list[Call] = [
        ("c1", "get_weather", {"city": "上海"}),
        ("c2", "create_order", {"item": "已下架的杯子"}),
        ("c3", "get_weather", {"city": "北京"}),
        ("c4", "create_order", {"item": "雨伞"}),
    ]
    results = await run_batch(calls)
    log("整批结束")
    for call_id, result in results.items():
        print(f"{call_id} {json.dumps(result, ensure_ascii=False)}")


if __name__ == "__main__":
    asyncio.run(main())
