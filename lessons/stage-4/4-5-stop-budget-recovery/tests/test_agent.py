from __future__ import annotations

import asyncio
from collections.abc import Callable, Coroutine
from functools import partial
from types import ModuleType
from typing import Any

import pytest
from fakes import (
    RecordingDesk,
    ScriptedModel,
    call,
    check_run,
    error_code,
    request_tools,
    results_of,
    text,
)
from lesson_kit import (
    assert_equal,
    assert_raises,
    assert_raises_async,
    await_within,
    call_within,
    import_target,
    start_mock_llm,
)

type Play = Callable[[Coroutine[Any, Any, Any]], Any]

RICH = 100_000_000


@pytest.fixture(scope="session")
def desk_module(agent: ModuleType) -> ModuleType:
    return import_target("desk")


def test_retry_delay(agent: ModuleType, chat: ModuleType, state: ModuleType) -> None:
    """只重试明确的临时错误，先听服务端说等多久，等不起就不等"""
    limits = state.Limits(retries=3)

    def delay(code: str, status: int | None, used: int = 0, **options: Any) -> Any:
        remaining = options.pop("remaining", 60)
        error = chat.ModelError(code, status=status, **options)
        return call_within(lambda: agent.retry_delay(error, used, limits, remaining), seconds=2)

    pointless: list[tuple[str, int]] = [
        ("llm_error", 400),
        ("llm_error", 401),
        ("llm_error", 403),
        ("llm_error", 404),
        ("llm_quota_exhausted", 429),
    ]
    for code, status in pointless:
        assert_equal(
            f"{code}，HTTP {status}：再发一次也一样，不重试",
            expected=None,
            actual=delay(code, status),
        )
    temporary: list[tuple[str, int | None]] = [
        ("llm_rate_limited", 429),
        ("llm_error", 500),
        ("llm_error", 503),
        ("llm_timeout", None),
        ("llm_error", None),
    ]
    for code, state_code in temporary:
        assert_equal(
            f"{code}，HTTP 状态 {state_code}：过一会儿可能就好，返回等待的秒数",
            expected=True,
            actual=isinstance(delay(code, state_code), (int, float)),
        )
    for used, longest in ((0, 0.5), (1, 1.0), (2, 2.0)):
        samples = [delay("llm_error", 500, used) for _ in range(30)]
        assert_equal(
            f"已经重试 {used} 次，等待应在 {longest / 2:g} 到 {longest:g} 秒之间，越往后越久",
            expected=(True, True),
            actual=(min(samples) >= longest / 2, max(samples) <= longest),
        )
        assert_equal(
            "30 次算出的等待都一样，没有随机抖动", expected=False, actual=len(set(samples)) == 1
        )
    assert_equal(
        "服务端说 7 秒后再来", expected=7, actual=delay("llm_rate_limited", 429, retry_after=7)
    )
    assert_equal(
        "服务端说 7 秒，运行只剩 5 秒",
        expected=None,
        actual=delay("llm_rate_limited", 429, retry_after=7, remaining=5),
    )
    assert_equal("已经重试 3 次，上限是 3", expected=None, actual=delay("llm_error", 500, 3))


def test_ledger(
    agent: ModuleType, chat: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """每次请求记一行账，失败和重试也算，没有上报用量时按预留计费"""
    busy = chat.ModelError("llm_error", status=503)
    model = ScriptedModel(busy, text("好了"), usage=chat.Usage(7, 1))
    run = state.start_run("你好")
    play(agent.run_agent(run, model, RecordingDesk(desk_module), state.Limits(micro_yuan=RICH)))
    check_run(run, model)
    assert_equal(
        "先收到 503，重试后成功：status、answer 和账本每行的状态",
        expected=("completed", "好了", ["transient", "ok"]),
        actual=(run.status, run.answer, [row.status for row in run.ledger]),
    )
    first, second = run.ledger
    assert_equal(
        "第一行没有用量，按预留算；第二行上报了 7 和 1，是 7×2+1×8 微元",
        expected=(None, first.reserved, 22),
        actual=(first.usage, agent.charged(first), agent.charged(second)),
    )
    assert_equal(
        "预留的钱",
        expected=state.reserve(model.requests[0], state.Limits().output_tokens),
        actual=first.reserved,
    )
    reported_zero = state.Attempt("model", "请求模型", 500, "ok", chat.Usage(0, 0))
    assert_equal("服务端明确上报 0 和 0", expected=0, actual=agent.charged(reported_zero))
    assert_equal("请求次数和账本行数", expected=2, actual=len(model.requests))
    assert_equal(
        "重试之前等了一会儿（秒）", expected=True, actual=model.times[1] - model.times[0] >= 0.25
    )


def test_budget(
    agent: ModuleType, chat: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """剩下的钱不够下一次请求的预留时，不再发起请求"""
    start = state.start_run("你好").messages
    price = state.reserve(start, 1000)
    for spare, status, sent in ((0, "completed", 1), (-1, "budget", 0)):
        model = ScriptedModel(text("好了"))
        run = state.start_run("你好")
        limits = state.Limits(micro_yuan=price + spare)
        play(agent.run_agent(run, model, RecordingDesk(desk_module), limits))
        assert_equal(
            f"第一次请求要预留 {price} 微元，预算 {price + spare}：看 status 和请求次数",
            expected=(status, sent),
            actual=(run.status, len(model.requests)),
        )
    # 第一次请求失败，没有上报用量，占着预留的钱，剩下的不够再试一次
    model = ScriptedModel(chat.ModelError("llm_error", status=500), text("好了"))
    run = state.start_run("你好")
    limits = state.Limits(micro_yuan=price * 2 - 1)
    play(agent.run_agent(run, model, RecordingDesk(desk_module), limits))
    check_run(run, model)
    assert_equal(
        "失败的那次没有上报用量，重试之前也要检查预算",
        expected=("budget", 1),
        actual=(run.status, len(model.requests)),
    )
    # 最后一次实际花的比预留还多，但答复已经收到了
    model = ScriptedModel(text("好了"), usage=chat.Usage(RICH, 0))
    run = state.start_run("你好")
    play(agent.run_agent(run, model, RecordingDesk(desk_module), state.Limits(micro_yuan=price)))
    assert_equal(
        "答复已经收到，实际费用超出预算：钱已经花了，答复照样有效",
        expected=("completed", "好了"),
        actual=(run.status, run.answer),
    )

    # 调用方可以换掉工具定义，也可以少发几条消息，预留都按真正发出去的算
    async def last_only(run: Any) -> list[Any]:
        return list(run.messages[-1:])

    history = [*start, {"role": "assistant", "content": "上一轮很长。" * 50}]
    options: list[tuple[str, dict[str, Any], int, int]] = [
        ("传了 definitions，只有一个空的工具列表", {"definitions": lambda: []}, 4, 4),
        ("传了 prepare，只发最后一条消息", {"prepare": last_only}, 1, 4),
    ]
    for title, option, sent, kept in options:
        run = state.start_run("继续", history)
        messages = run.messages[-sent:]
        price = state.reserve(messages, 1000, option.get("definitions"))
        model = ScriptedModel(text("好了"))
        limits = state.Limits(micro_yuan=price)
        play(agent.run_agent(run, model, RecordingDesk(desk_module), limits, **option))
        assert_equal(
            f"{title}，预算正好够发它们：status、发出的消息条数、预留的钱",
            expected=("completed", sent, price),
            actual=(
                run.status,
                len(model.requests[0]) if model.requests else 0,
                run.ledger[0].reserved if run.ledger else 0,
            ),
        )
        assert_equal(
            f"{title}：run.messages 仍是完整的历史，后面多了一条答复",
            expected=kept + 1,
            actual=len(run.messages),
        )


def test_steps(
    agent: ModuleType, chat: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """重试也占一步，用完步数就停；重试用完还失败，留下错误码"""

    def failing() -> ScriptedModel:
        return ScriptedModel(*(chat.ModelError("llm_error", status=503) for _ in range(9)))

    for steps, retries, status, sent in ((2, 5, "step_limit", 2), (8, 2, "failed", 3)):
        model = failing()
        run = state.start_run("你好")
        limits = state.Limits(steps=steps, retries=retries, micro_yuan=RICH)
        play(agent.run_agent(run, model, RecordingDesk(desk_module), limits))
        check_run(run, model)
        assert_equal(
            f"每次都是 503，steps={steps}，retries={retries}：看 status 和请求次数",
            expected=(status, sent),
            actual=(run.status, len(model.requests)),
        )
    assert_equal(
        "重试用完：run.error 的错误码，账本最后一行的状态",
        expected=("llm_error", "failed"),
        actual=(getattr(run.error, "code", None), run.ledger[-1].status),
    )
    model = ScriptedModel(chat.ModelError("llm_error", status=401))
    run = state.start_run("你好")
    limits = state.Limits(micro_yuan=RICH)
    play(agent.run_agent(run, model, RecordingDesk(desk_module), limits))
    assert_equal(
        "密钥不对（401）：看 status 和请求次数",
        expected=("failed", 1),
        actual=(run.status, len(model.requests)),
    )
    # 限流之后已经没有步数了，等满 5 秒也没有下一次请求
    model = ScriptedModel(chat.ModelError("llm_rate_limited", status=429, retry_after=5))
    run = state.start_run("你好")
    limits = state.Limits(steps=1, micro_yuan=RICH)
    spent = _timed(play, agent.run_agent(run, model, RecordingDesk(desk_module), limits))
    assert_equal(
        "steps=1，收到 429，要求等 5 秒：status，停下之前白等了几秒",
        expected=("step_limit", 0),
        actual=(run.status, round(spent)),
    )
    assert_equal(
        "同一次运行，run.error 的错误码（要让用户看到真正的原因是限流）",
        expected="llm_rate_limited",
        actual=getattr(run.error, "code", None),
    )


def test_tool_retry(
    agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """只读工具和认幂等键的写入可以重试，每次重试用同一个键"""
    model = ScriptedModel(request_tools(call("a", "look"), call("b", "save")), text("好了"))
    desk = RecordingDesk(desk_module, look=["lost", {"value": 1}], save=["lost", {"saved": True}])
    run = state.start_run("查一下，再存草稿")
    play(agent.run_agent(run, model, desk, state.Limits(micro_yuan=RICH)))
    check_run(run, model)
    assert_equal(
        "两个工具第一次都没收到回应，第二次成功：status 和回传的结果",
        expected=("completed", [{"value": 1}, {"saved": True}]),
        actual=(run.status, results_of(run)),
    )
    assert_equal(
        "工具的每次执行都有一行账",
        expected=["look", "look", "save", "save"],
        actual=[row.label for row in run.ledger if row.kind != "model"],
    )
    assert_equal("两次 save 用的幂等键有几种", expected=1, actual=len(set(desk.keys["save"])))

    # 另一次任务里，模型给出同样的调用 ID
    other = RecordingDesk(desk_module)
    model = ScriptedModel(request_tools(call("b", "save")), text("好了"))
    second = state.start_run("再存一份")
    play(agent.run_agent(second, model, other, state.Limits(micro_yuan=RICH)))
    assert_equal(
        "两次任务的调用 ID 都是 b，幂等键是不是一样（一样的话第二份草稿存不进去）",
        expected=False,
        actual=other.keys["save"][0] == desk.keys["save"][0],
    )

    # 只读工具一直没有回应：告诉模型，由它换个办法
    model = ScriptedModel(request_tools(call("a", "look")), text("查不到"))
    desk = RecordingDesk(desk_module, look=["lost"] * 9)
    run = state.start_run("查一下")
    play(agent.run_agent(run, model, desk, state.Limits(micro_yuan=RICH, retries=2)))
    check_run(run, model)
    assert_equal(
        "只读工具试了 3 次都没有回应：status、执行次数、回传的结果里有没有 error",
        expected=("completed", 3, True),
        actual=(run.status, len(desk.done), all(error_code(item) for item in results_of(run))),
    )

    # 认幂等键的写入一直没有回应：也许已经写进去了，不能告诉模型没做成
    model = ScriptedModel(request_tools(call("a", "save")), text("存好了"))
    desk = RecordingDesk(desk_module, save=["lost"] * 3)
    run = state.start_run("存草稿")
    limits = state.Limits(micro_yuan=RICH, retries=2)
    play(agent.run_agent(run, model, desk, limits))
    check_run(run, model)
    assert_equal(
        "存草稿试了 3 次都没有回应，不知道存没存上：status、请求模型几次",
        expected=("uncertain_write", 1),
        actual=(run.status, len(model.requests)),
    )
    play(agent.run_agent(run, model, desk, limits))
    check_run(run, model)
    assert_equal(
        "接着跑，这次有回应：status 和回传的结果",
        expected=("completed", [{"ok": "save"}]),
        actual=(run.status, results_of(run)),
    )
    assert_equal(
        "停下前后一共 4 次存草稿，用的幂等键有几种（换了键就会存出两份）",
        expected=1,
        actual=len(set(desk.keys["save"])),
    )


def test_uncertain_write(
    agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """没有幂等键的写入没收到回应时停下来核对，接着跑也不会重发"""
    model = ScriptedModel(request_tools(call("a", "look"), call("b", "send")), text("发好了"))
    desk = RecordingDesk(desk_module, send=["lost"])
    run = state.start_run("查完发邮件")
    limits = state.Limits(micro_yuan=RICH)
    play(agent.run_agent(run, model, desk, limits))
    check_run(run, model)
    assert_equal(
        "邮件发出去了，没收到回应：status、发送次数、请求次数",
        expected=("uncertain_write", 1, 1),
        actual=(run.status, desk.done.count("send"), len(model.requests)),
    )
    play(agent.run_agent(run, model, desk, limits))
    assert_equal(
        "没有核对就再跑一次：status 和发送次数",
        expected=("uncertain_write", 1),
        actual=(run.status, desk.done.count("send")),
    )
    state.settle(run, "b", {"sent": True})
    play(agent.run_agent(run, model, desk, limits))
    check_run(run, model)
    assert_equal(
        "核对后补上结果，再跑一次：status，两个工具一共各执行几次",
        expected=("completed", 1, 1),
        actual=(run.status, desk.done.count("look"), desk.done.count("send")),
    )


def test_approval(
    agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """要确认的调用同意之前不执行，只读的也一样；已完成的不重做，拒绝也给模型一个结果"""
    for approved, times in ((True, 1), (False, 0)):
        batch = request_tools(
            call("a", "look"),
            call("b", "publish"),
            call("c", "other"),
            call("d", "save"),
            call("e", "peek"),
        )
        model = ScriptedModel(batch, text("处理完了"))
        desk = RecordingDesk(desk_module)
        run = state.start_run("查完发公告")
        limits = state.Limits(micro_yuan=RICH)
        play(agent.run_agent(run, model, desk, limits))
        check_run(run, model)
        assert_equal(
            "五个调用里 b、e 要确认：status、在等谁",
            expected=("waiting_approval", ["b", "e"]),
            actual=(run.status, run.pending and sorted(run.pending.waiting)),
        )
        assert_equal(
            "用户还没决定，要确认的两个工具各执行了几次（publish 是写入，peek 只读）",
            expected=(0, 0),
            actual=(desk.done.count("publish"), desk.done.count("peek")),
        )
        assert_equal(
            "用户还没决定，同一批里不用确认的写入 save 执行了几次",
            expected=0,
            actual=desk.done.count("save"),
        )
        assert_equal(
            "不用确认的只读工具照常执行：执行过的工具",
            expected={"look", "other"},
            actual=set(desk.done),
        )
        play(agent.run_agent(run, model, desk, limits))
        assert_equal(
            "用户还没决定就再跑一次：status 和执行次数",
            expected=("waiting_approval", 2),
            actual=(run.status, len(desk.done)),
        )
        state.decide(run, "b", approved)
        state.decide(run, "e", approved)
        play(agent.run_agent(run, model, desk, limits))
        check_run(run, model)
        answered = "同意" if approved else "拒绝"
        assert_equal(
            f"两个都{answered}之后：status，publish、peek、look、other、save 各执行几次",
            expected=("completed", times, times, 1, 1, 1),
            actual=(
                run.status,
                *(desk.done.count(name) for name in ("publish", "peek", "look", "other", "save")),
            ),
        )
        results = results_of(run)
        assert_equal(
            f"{answered}之后，publish 和 peek 的结果里有没有错误码",
            expected=(not approved, not approved),
            actual=tuple(error_code(results[index]) is not None for index in (1, 4)),
        )


def test_no_progress(
    agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """连续几轮调用和结果都一样，或者工具全部失败，就停下来"""
    failed = {"error": {"code": "not_found", "message": "没有"}}

    def rounds(*arguments: str) -> list[Any]:
        return [request_tools(call(f"id{i}", "look", q=item)) for i, item in enumerate(arguments)]

    cases: list[tuple[str, list[Any], list[object], str, int]] = [
        ("三轮完全一样", rounds("甲", "甲", "甲", "甲"), [], "repeated", 3),
        ("参数每轮都不同", rounds("甲", "乙", "丙", "丁"), [], "completed", 5),
        (
            "参数一样，结果在变（在等一个任务做完）",
            rounds("甲", "甲", "甲", "甲"),
            [{"done": i} for i in range(4)],
            "completed",
            5,
        ),
        (
            "参数不同，三轮全部失败",
            rounds("甲", "乙", "丙", "丁"),
            [failed] * 4,
            "tool_failures",
            3,
        ),
        (
            "失败两轮之后成功过一轮",
            rounds("甲", "乙", "丙", "丁"),
            [failed, failed, {"value": 1}, failed],
            "completed",
            5,
        ),
    ]
    for title, script, outcomes, status, sent in cases:
        model = ScriptedModel(*script, text("好了"))
        run = state.start_run("一直查")
        desk = RecordingDesk(desk_module, look=outcomes)
        limits = state.Limits(micro_yuan=RICH, same_rounds=3, failed_rounds=3)
        play(agent.run_agent(run, model, desk, limits))
        check_run(run, model)
        assert_equal(
            f"{title}：看 status 和请求次数",
            expected=(status, sent),
            actual=(run.status, len(model.requests)),
        )


def test_deadline(
    agent: ModuleType, chat: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """总时限管住请求、重试前的等待和工具，到点就停"""
    busy = [chat.ModelError("llm_error", status=503) for _ in range(30)]
    cases: list[tuple[str, ScriptedModel, dict[str, list[object]]]] = [
        ("模型一直不回复", ScriptedModel(3600.0, text("太晚了")), {}),
        ("工具一直不回复", ScriptedModel(request_tools(call("a", "look"))), {"look": [3600.0]}),
        (
            "请求用了 6 秒，工具又用了 6 秒，单独看都不超时",
            ScriptedModel(6.0, request_tools(call("a", "look")), text("太晚了")),
            {"look": [6.0, {"value": 1}]},
        ),
    ]
    for title, model, outcomes in cases:
        run = state.start_run("你好")
        limits = state.Limits(micro_yuan=RICH, seconds=10)
        spent = _timed(
            play, agent.run_agent(run, model, RecordingDesk(desk_module, **outcomes), limits)
        )
        check_run(run, model)
        assert_equal(
            f"{title}，seconds=10：status，到点之后没有拖延",
            expected=("timeout", True),
            actual=(run.status, 9.9 <= spent <= 10.5),
        )
    model = ScriptedModel(*busy)
    run = state.start_run("你好")
    limits = state.Limits(micro_yuan=RICH, seconds=10, retries=99, steps=99)
    spent = _timed(play, agent.run_agent(run, model, RecordingDesk(desk_module), limits))
    assert_equal(
        "一直 503，允许重试 99 次，seconds=10：没有一直重试下去",
        expected=(True, True),
        actual=(run.status in ("failed", "timeout"), spent <= 10.5),
    )


def _timed(play: Play, coroutine: Coroutine[Any, Any, Any]) -> float:
    async def measure() -> float:
        loop = asyncio.get_running_loop()
        started = loop.time()
        await coroutine
        return loop.time() - started

    spent: float = play(measure())
    return spent


def test_cancel(agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play) -> None:
    """用户取消时记下 cancelled 并把取消传出去，发出去的写入不会被忘掉"""

    async def cancel_during(
        run: Any, model: ScriptedModel, desk: RecordingDesk, limits: Any
    ) -> None:
        task = asyncio.create_task(agent.run_agent(run, model, desk, limits))
        await asyncio.sleep(2)
        task.cancel()
        await assert_raises_async(
            asyncio.CancelledError,
            await_within(task, seconds=30),
            note="取消之后，等待这个任务的人应该收到 CancelledError",
        )

    limits = state.Limits(micro_yuan=RICH)
    run = state.start_run("你好")
    model = ScriptedModel(3600.0, text("太晚了"))
    play(cancel_during(run, model, RecordingDesk(desk_module), limits))
    check_run(run, model)
    assert_equal(
        "请求模型的途中取消：status 和账本行数",
        expected=("cancelled", 1),
        actual=(run.status, len(run.ledger)),
    )

    run = state.start_run("发邮件")
    model = ScriptedModel(request_tools(call("b", "send")), text("发好了"))
    desk = RecordingDesk(desk_module, send=[3600.0])
    play(cancel_during(run, model, desk, limits))
    check_run(run, model)
    assert_equal("发邮件的途中取消：status", expected="cancelled", actual=run.status)
    play(agent.run_agent(run, model, desk, limits))
    assert_equal(
        "接着跑：邮件可能已经发出去了，要先核对，不能再发一次",
        expected=("uncertain_write", 1),
        actual=(run.status, desk.done.count("send")),
    )


def test_not_finished(
    agent: ModuleType, state: ModuleType, desk_module: ModuleType, play: Play
) -> None:
    """没写完或被拒绝的回复不写进历史也不执行，没预料到的异常照常抛出"""
    limits = state.Limits(micro_yuan=RICH)
    cut = {**request_tools(call("a", "look")), "finish_reason": "length"}
    refusal = {"role": "assistant", "content": None, "refusal": "这个不能做"}
    cases = [
        ("带调用的回复被截断", cut, "incomplete"),
        ("模型拒绝了", {"message": refusal, "finish_reason": "stop"}, "refused"),
    ]
    for title, reply, status in cases:
        model = ScriptedModel(reply)
        run, desk = state.start_run("你好"), RecordingDesk(desk_module)
        before = len(run.messages)
        play(agent.run_agent(run, model, desk, limits))
        assert_equal(
            f"{title}：status，历史多了几条，工具执行几次",
            expected=(status, 0, 0),
            actual=(run.status, len(run.messages) - before, len(desk.done)),
        )
        assert_equal(
            f"{title}：回复留在 run.dropped 里",
            expected=reply["message"],
            actual=run.dropped and run.dropped["message"],
        )

    surprises: list[tuple[str, type[Exception]]] = [
        ("工具代码里有 bug，抛出 KeyError", KeyError),
        ("工具自己抛出 TimeoutError，总时限还远没有到", TimeoutError),
    ]
    for title, error in surprises:
        run = state.start_run("查一下")
        model = ScriptedModel(request_tools(call("a", "look")), text("好了"))
        desk = RecordingDesk(desk_module, look=[error("出错了")])
        assert_raises(
            (error, ExceptionGroup),  # 用 TaskGroup 执行工具时，异常会包在一组里
            partial(play, agent.run_agent(run, model, desk, limits)),
            note=f"{title}：没预料到的异常要照常抛出去，不能当作正常停下",
        )
        check_run(run, model)
        assert_equal(f"{title}：status", expected="failed", actual=run.status)


def test_resume(
    agent: ModuleType, chat: ModuleType, state: ModuleType, desk_module: ModuleType
) -> None:
    """每种停止之后放宽限制再跑一次，能接着做完，模型接口照常接受"""
    prompt = (
        "发一条公告。[[scenario:call-tool]] "
        '{"name":"publish_notice","arguments":{"text":"周五休息"}}'
    )
    with start_mock_llm() as server:
        model = chat.chat_model(server.base_url, request_seconds=5)
        desk = desk_module.Desk()
        run = state.start_run(prompt)

        def go(limits: Any) -> None:
            call_within(lambda: asyncio.run(agent.run_agent(run, model, desk, limits)), seconds=8)

        poor = state.Limits(micro_yuan=1)
        single = state.Limits(steps=1)
        roomy = state.Limits()
        for title, limits, status in (
            ("预算只有 1 微元", poor, "budget"),
            ("只许请求 1 次", single, "waiting_approval"),
        ):
            go(limits)
            assert_equal(f"{title}：status", expected=status, actual=run.status)
        state.decide(run, run.pending.waiting[0], True)
        go(single)
        assert_equal(
            "同意之后，公告发出去了，但步数已经用完：status 和公告",
            expected=("step_limit", ["周五休息"]),
            actual=(run.status, desk.notices),
        )
        go(roomy)
        assert_equal(
            "放宽步数接着跑（failed 说明模型服务拒绝了请求，多半是历史不合法）",
            expected=("completed", "完成", ["周五休息"]),
            actual=(run.status, run.answer, desk.notices),
        )
        requests = len(run.ledger)
        go(roomy)
        assert_equal("已经完成的任务再跑一次，账本行数", expected=requests, actual=len(run.ledger))
    assert_raises(
        ValueError,
        lambda: state.decide(run, "x", True),
        note="没有在等确认的调用，不能替它做决定",
    )
