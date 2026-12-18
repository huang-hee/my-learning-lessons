import asyncio
from collections.abc import Callable, Coroutine
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, await_within


def play(
    m: ModuleType,
    calls: list[Any],
    outcomes: list[Any],
    *,
    steps: int = 10,
    budget: int = 100,
    retries: int = 1,
    now: Callable[[], float] = lambda: 0.0,
    seconds: float = 2.0,
) -> tuple[str, list[Any], list[str]]:
    ledger: list[Any] = []
    seen: list[str] = []
    script = iter(outcomes)

    def plan(rows: Any) -> Any:
        index = sum(row.status == "ok" for row in rows)
        return calls[index] if index < len(calls) else None

    async def invoke(call: Any) -> Any:
        seen.append(call.label)
        effect = next(script)
        if isinstance(effect, Exception):
            raise effect
        return effect() if callable(effect) else effect

    result = m.run(plan, invoke, m.Limits(steps, budget, seconds, retries), ledger, now=now)

    async def limited() -> str:
        stop: str = await await_within(result, seconds=3)
        return stop

    return asyncio.run(limited()), ledger, seen


def test_observe(scheduler: ModuleType) -> None:
    """按上一条结果决定下一步，任务完成后停止"""
    m = scheduler
    seen: list[str] = []
    ledger: list[Any] = []

    def plan(rows: Any) -> Any:
        if not rows:
            return m.Call("查天气", "read")
        if len(rows) == 1 and rows[0].value == "下雨":
            return m.Call("查室内场地", "read")
        return None

    async def invoke(call: Any) -> Any:
        seen.append(call.label)
        return m.Reply("下雨" if call.label == "查天气" else "展馆")

    async def scenario() -> None:
        stop = await m.run(plan, invoke, m.Limits(2, 0, 2, 0), ledger)
        assert_equal("最后一步正好用完时，仍可正常完成", expected="completed", actual=stop)
        assert_equal("下一步读取上次执行的结果", expected=["查天气", "查室内场地"], actual=seen)
        assert_equal(
            "保留每步的返回值", expected=["下雨", "展馆"], actual=[row.value for row in ledger]
        )

    run_case(scenario())


def test_steps(scheduler: ModuleType) -> None:
    """达到调用次数上限时，不再发起下一次调用"""
    m = scheduler
    calls = [m.Call(label, "read") for label in ("甲", "乙", "丙")]
    for cap in (0, 1, 2):
        stop, rows, seen = play(m, calls, [m.Reply("好")] * 3, steps=cap)
        assert_equal(
            "次数检查要放在发起前，拦下的调用不进账",
            expected=("steps", cap, ["甲", "乙", "丙"][:cap]),
            actual=(stop, len(rows), seen),
        )


def test_admission(scheduler: ModuleType) -> None:
    """每次发起前检查金额预算，剩余金额刚好够时可以发起"""
    m = scheduler
    calls = [m.Call("拟答复", "model", 24), m.Call("做摘要", "model", 12)]
    results = [m.Reply("好", m.Usage(2, 2)), m.Reply("好", m.Usage(1, 1))]
    for budget, expected in (
        (23, ("budget", [])),
        (31, ("budget", ["拟答复"])),
        (32, ("completed", ["拟答复", "做摘要"])),
    ):
        stop, _, seen = play(m, calls, results, budget=budget)
        assert_equal("用上一笔结算后的余额判断下一笔预留", expected=expected, actual=(stop, seen))


def test_accounting(scheduler: ModuleType) -> None:
    """账本逐次记下成功、失败、零用量和缺报用量"""
    m = scheduler
    stop, rows, seen = play(
        m,
        [m.Call("拟答复", "model", 20), m.Call("做摘要", "model", 15)],
        [
            m.CallFailed(transient=True, usage=m.Usage(7, 1)),
            m.Reply("好", m.Usage(0, 0)),
            m.Reply("没上报"),
        ],
    )
    assert_equal(
        "一次尝试占一行，成功也可能缺报，零必须保留原值",
        expected=(
            "completed",
            ["拟答复", "拟答复", "做摘要"],
            [("transient", m.Usage(7, 1)), ("ok", m.Usage(0, 0)), ("ok", None)],
        ),
        actual=(stop, seen, [(row.status, row.usage) for row in rows]),
    )
    for budget, expected in (
        (51, ("budget", ["模型"])),
        (52, ("completed", ["模型", "模型"])),
    ):
        stop, _, seen = play(
            m,
            [m.Call("模型", "model", 30)],
            [m.CallFailed(transient=True, usage=m.Usage(7, 1)), m.Reply("好", m.Usage(0, 0))],
            budget=budget,
        )
        assert_equal(
            f"预算 {budget} 微元，失败的 7 个输入和 1 个输出占用 22 微元，重试还需预留 30 微元",
            expected=expected,
            actual=(stop, seen),
        )


def test_retry(scheduler: ModuleType) -> None:
    """只重试暂时失败的模型或只读调用，重试受次数上限约束"""
    m = scheduler
    failure = m.CallFailed(transient=True)
    calls = [m.Call("查天气", "read"), m.Call("模型", "model", 10)]
    for retry_limit, steps, outcomes, expected in (
        (
            1,
            4,
            [failure, m.Reply("好"), failure, m.Reply("好")],
            ("completed", ["查天气", "查天气", "模型", "模型"]),
        ),
        (1, 4, [failure] * 4, ("failed", ["查天气", "查天气"])),
        (3, 1, [failure] * 4, ("steps", ["查天气"])),
        (0, 4, [failure] * 4, ("failed", ["查天气"])),
        (3, 4, [m.CallFailed()] * 4, ("failed", ["查天气"])),
    ):
        stop, _, seen = play(m, calls, outcomes, steps=steps, retries=retry_limit)
        assert_equal(
            "初次失败后才用重试次数，每个新动作重置，重试仍占一步",
            expected=expected,
            actual=(stop, seen),
        )

    original = m.Call("查天气", "read")
    replacement = m.Call("查室内场地", "read")
    seen_calls: list[Any] = []
    ledger: list[Any] = []

    def plan(rows: Any) -> Any:
        if not rows:
            return original
        return replacement if rows[-1].status == "transient" else None

    async def invoke(call: Any) -> Any:
        seen_calls.append(call)
        if len(seen_calls) == 1:
            raise m.CallFailed(transient=True)
        return m.Reply("好")

    async def scenario() -> None:
        stop = await m.run(plan, invoke, m.Limits(3, 0, 2, 1), ledger)
        assert_equal(
            "暂时失败后重试原动作，不能发出计划器提出的新动作",
            expected=("completed", [original, original]),
            actual=(stop, seen_calls),
        )

    run_case(scenario())


def test_uncertain_write(scheduler: ModuleType) -> None:
    """写入结果不明时停下核对，避免重放写入"""
    m = scheduler
    calls: list[str] = []
    ledger: list[Any] = []
    draft = m.Call("建草稿", "write")

    async def invoke(call: Any) -> Any:
        calls.append("已建草稿")
        raise m.CallFailed(transient=True)

    async def scenario() -> None:
        stop = await m.run(lambda _: draft, invoke, m.Limits(5, 50, 2, 3), ledger)
        assert_equal(
            "草稿可能已写入，响应丢失时只尝试一次并保留记录",
            expected=("uncertain_write", ["已建草稿"], [("uncertain_write", draft)]),
            actual=(stop, calls, [(row.status, row.call) for row in ledger]),
        )

    run_case(scenario())


def test_balance(scheduler: ModuleType) -> None:
    """缺报时保留预留，实际结算超额时保留原账并停止"""
    m = scheduler
    calls = [m.Call("拟答复", "model", 23), m.Call("做摘要", "model", 12)]
    for first, budget, expected in (
        (m.Reply("好"), 34, ("budget", 1)),
        (m.Reply("好", m.Usage(0, 0)), 34, ("completed", 2)),
        (m.Reply("好", m.Usage(10, 3)), 30, ("budget", 1)),
    ):
        stop, rows, seen = play(m, calls, [first, m.Reply("好", m.Usage(0, 0))], budget=budget)
        assert_equal(
            "没有用量时沿用预留，有上报就用真实值，超额不掩盖",
            expected=expected,
            actual=(stop, len(seen)),
        )
        assert_equal("账本保留上报原值", expected=first.usage, actual=rows[0].usage)
    stop, rows, seen = play(m, [calls[0]], [m.Reply("最后一步", m.Usage(10, 3))], budget=30)
    assert_equal(
        "最后一步超额也要报告",
        expected=("budget", ["拟答复"], m.Usage(10, 3)),
        actual=(stop, seen, rows[0].usage),
    )


def test_deadline(scheduler: ModuleType) -> None:
    """总截止时间限制正在等待的调用，也限制下一次调用"""
    m = scheduler
    stop, rows, seen = play(m, [m.Call("甲", "read")], [m.Reply("好")], seconds=0)
    assert_equal(
        "起始时间就是截止点，首笔也不发起，账本为空",
        expected=("timeout", [], []),
        actual=(stop, seen, rows),
    )
    clock = [10.0]

    def finish() -> Any:
        clock[0] = 11.0
        return m.Reply("好")

    stop, _, seen = play(
        m,
        [m.Call("甲", "read"), m.Call("乙", "read")],
        [finish, m.Reply("好")],
        now=lambda: clock[0],
        seconds=1.0,
    )
    assert_equal("两次调用共用同一个截止点", expected=("timeout", ["甲"]), actual=(stop, seen))

    async def scenario(pending_call: Any) -> None:
        ledger: list[Any] = []
        cleaned: list[str] = []
        clock[0] = 50.0
        first = m.Call("先完成", "model", 19)

        async def invoke(call: Any) -> Any:
            if call.label == first.label:
                clock[0] = 149.95
                return m.Reply("好")
            try:
                await asyncio.Event().wait()
            finally:
                cleaned.append(call.label)

        stop = await m.run(
            lambda rows: pending_call if rows else first,
            invoke,
            m.Limits(4, 50, 100.0, 3),
            ledger,
            now=lambda: clock[0],
        )
        assert_equal(
            "第二次只给剩余的 0.05 秒，清理后以超时结束",
            expected=("timeout", [pending_call.label], [("ok", None), ("timeout", None)]),
            actual=(stop, cleaned, [(row.status, row.usage) for row in ledger]),
        )
        assert_equal(
            "超时后保留原始调用，便于核对已发出的写入",
            expected=pending_call,
            actual=ledger[-1].call,
        )
        assert_equal(
            "超时的调用未上报用量，仍占用该次预留",
            expected=pending_call.reserve_micro_yuan,
            actual=m.charged(ledger[-1]),
        )

    run_case(scenario(m.Call("等模型", "model", 19)))
    run_case(scenario(m.Call("建草稿", "write")))


def test_cancel(scheduler: ModuleType) -> None:
    """外部取消后完成清理并把取消传回，不再发起调用"""
    m = scheduler

    async def scenario(pending_call: Any) -> None:
        entered = asyncio.Event()
        cleaned: list[str] = []
        calls: list[str] = []
        ledger: list[Any] = []

        async def invoke(call: Any) -> Any:
            calls.append(call.label)
            try:
                entered.set()
                await asyncio.Event().wait()
            finally:
                await asyncio.sleep(0)
                cleaned.append(call.label)

        task = asyncio.create_task(
            m.run(lambda _: pending_call, invoke, m.Limits(8, 50, 30, 3), ledger)
        )
        await entered.wait()
        task.cancel()
        cancelled = False
        try:
            await task
        except asyncio.CancelledError:
            cancelled = True

        assert_equal(
            "取消向外抛出前，要留下尚未上报的尝试且清理完毕",
            expected=(True, [pending_call.label], [pending_call.label], [("cancelled", None)]),
            actual=(cancelled, calls, cleaned, [(row.status, row.usage) for row in ledger]),
        )
        assert_equal(
            "取消后保留原始调用，便于核对已发出的写入",
            expected=pending_call,
            actual=ledger[0].call,
        )
        assert_equal(
            "取消的调用未上报用量，仍占用该次预留",
            expected=pending_call.reserve_micro_yuan,
            actual=m.charged(ledger[0]),
        )

    run_case(scenario(m.Call("等模型", "model", 7)))
    run_case(scenario(m.Call("建草稿", "write")))


def run_case(scenario: Coroutine[Any, Any, None]) -> None:
    async def limited() -> None:
        await await_within(scenario, seconds=3)

    asyncio.run(limited())
