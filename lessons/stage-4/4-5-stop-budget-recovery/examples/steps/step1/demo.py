import asyncio
from collections.abc import Sequence

from scheduler import (
    Attempt,
    Call,
    CallFailed,
    Limits,
    Reply,
    Usage,
    charged,
    run,
)


def show(ledger: Sequence[Attempt]) -> None:
    for index, row in enumerate(ledger, 1):
        if row.usage is None:
            used = "未上报" if row.call.kind == "model" else "无模型用量"
        else:
            used = f"输入 {row.usage.input_tokens} / 输出 {row.usage.output_tokens}"
        print(f"  {index}. {row.call.label} {row.status}｜{used}｜占用 {charged(row)} 微元")
    print(f"  总占用 {sum(charged(row) for row in ledger)} 微元")


# #region recovery
async def account() -> None:
    print("① 预算 100 微元：模型出错一次，重试后成功")
    ledger: list[Attempt] = []
    calls = [Call("草拟说明", "model", 30), Call("复核措辞", "model", 35)]
    scripted: list[CallFailed | Reply] = [
        CallFailed(transient=True, usage=Usage(7, 1)),
        Reply("好"),
        Reply("好", Usage(0, 0)),
    ]
    reports = iter(scripted)

    def plan(rows: Sequence[Attempt]) -> Call | None:
        done = sum(row.status == "ok" for row in rows)
        return calls[done] if done < len(calls) else None

    async def invoke(call: Call) -> Reply:
        report = next(reports)
        if isinstance(report, CallFailed):
            raise report
        return report

    print(f"  停止原因 {await run(plan, invoke, Limits(5, 100, 2, 1), ledger)}")
    show(ledger)


# #endregion recovery


async def budget() -> None:
    print("② 预算 24 微元：两个调用各预留 16 微元")
    ledger: list[Attempt] = []

    async def invoke(call: Call) -> Reply:
        return Reply("好", Usage(2, 1))

    def plan(rows: Sequence[Attempt]) -> Call | None:
        return Call("检查文本", "model", 16) if len(rows) < 2 else None

    print(f"  停止原因 {await run(plan, invoke, Limits(3, 24, 2, 1), ledger)}")
    show(ledger)


async def write() -> None:
    print("③ 写入后连接断开：检查是否多建了草稿")
    ledger: list[Attempt] = []
    drafts: list[str] = []

    async def invoke(call: Call) -> Reply:
        drafts.append("出差说明")
        raise CallFailed(transient=True)

    stop = await run(lambda _: Call("新建草稿", "write"), invoke, Limits(5, 100, 2, 3), ledger)
    print(f"  停止原因 {stop}｜草稿数 {len(drafts)}")
    show(ledger)


# #region waiting
async def waiting(*, cancel: bool) -> None:
    print("⑤ 调用方发出取消" if cancel else "④ 等待中的模型调用耗尽总时间")
    ledger: list[Attempt] = []
    entered = asyncio.Event()

    async def invoke(call: Call) -> Reply:
        try:
            entered.set()
            await asyncio.Event().wait()
            raise AssertionError("挂起的替身只能从取消中退出")
        finally:
            print("  调用器已清理")

    limits = Limits(5, 100, 2 if cancel else 0.05, 1)
    async with asyncio.timeout(3):
        task = asyncio.create_task(
            run(lambda _: Call("等模型", "model", 17), invoke, limits, ledger)
        )
        await entered.wait()
        if cancel:
            task.cancel()
        try:
            print(f"  停止原因 {await task}")
        except asyncio.CancelledError:
            if not cancel:
                raise
            print("  调用方收到 CancelledError")
    show(ledger)


# #endregion waiting


async def main() -> None:
    for scene in (account, budget, write):
        try:
            await scene()
        except CallFailed:
            print("  调用失败，暂未转成账本记录")
    try:
        await waiting(cancel=False)
    except TimeoutError:
        print("  示例结束等待：调度器未在设定时间内停止")
    await waiting(cancel=True)


if __name__ == "__main__":
    asyncio.run(main())
