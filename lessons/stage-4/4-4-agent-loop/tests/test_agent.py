from __future__ import annotations

import json
from collections import deque
from collections.abc import Callable, Sequence
from copy import deepcopy
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises, call_within, start_mock_llm

type Message = dict[str, Any]
type Reply = dict[str, Any]


def text(content: str | None, *, reason: str = "stop", **extra: object) -> Reply:
    message = {"role": "assistant", "content": content, **extra}
    return {"message": message, "finish_reason": reason}


def call(call_id: str, name: str, **arguments: object) -> Message:
    function = {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)}
    return {"id": call_id, "type": "function", "function": function}


def request_tools(*calls: Message, content: str | None = None, reason: str = "tool_calls") -> Reply:
    # provider_note 代表服务商加的字段（如推理内容），循环不认识它，也要原样带回
    message = {
        "role": "assistant",
        "content": content,
        "tool_calls": list(calls),
        "provider_note": "keep-me",
    }
    return {"message": message, "finish_reason": reason}


class ScriptedModel:
    """按顺序给出准备好的回复，记下每次收到的消息。回复是异常时抛出它。"""

    def __init__(self, *replies: Reply | Exception) -> None:
        self.replies = deque(replies)
        self.requests: list[list[Message]] = []

    def __call__(self, messages: Sequence[Message]) -> Reply:
        self.requests.append([deepcopy(message) for message in messages])
        reply = self.replies.popleft() if self.replies else text("多请求了一次")
        if isinstance(reply, Exception):
            raise reply
        return deepcopy(reply)


def check_history(messages: Sequence[Message], where: str) -> None:
    """每个工具调用后面都要紧跟它的结果，一个调用一条，不多不少。"""
    waiting: list[str] = []
    for index, message in enumerate(messages):
        if message["role"] == "tool":
            call_id = message.get("tool_call_id")
            if call_id not in waiting:
                assert_equal(
                    f"{where}的第 {index} 条是工具结果，前面没有等着它的调用",
                    expected=f"ID 属于 {waiting}",
                    actual=call_id,
                )
            waiting.remove(str(call_id))
            assert_equal(
                f"{where}的第 {index} 条工具结果，content 应该是字符串",
                expected="str",
                actual=type(message.get("content")).__name__,
            )
            continue
        assert_equal(f"{where}的第 {index} 条之前，还没有结果的调用", expected=[], actual=waiting)
        waiting = [item["id"] for item in message.get("tool_calls") or []]
    assert_equal(f"{where}结束时，还没有结果的调用", expected=[], actual=waiting)


def run(agent: ModuleType, prompt: str, model: ScriptedModel, **options: object) -> Any:
    """运行一次，并检查发出的每次请求和返回的历史是否合法。"""
    result = call_within(lambda: agent.run_agent(prompt, model, **options), seconds=3)
    for number, request in enumerate(model.requests, 1):
        check_history(request, f"第 {number} 次请求的消息")
    check_history(result.messages, "返回的 messages ")
    return result


def results_of(messages: Sequence[Message]) -> dict[str, Any]:
    return {
        message["tool_call_id"]: json.loads(message["content"])
        for message in messages
        if message["role"] == "tool"
    }


def error_code(result: Any) -> object:
    error = result.get("error") if isinstance(result, dict) else None
    return error.get("code") if isinstance(error, dict) else None


def test_direct_answer(agent: ModuleType) -> None:
    """模型直接给出完整答复时立即结束，并返回这条答复"""
    reply = text("你好，需要查哪个城市？")
    model = ScriptedModel(reply)
    result = run(agent, "你好", model)
    assert_equal(
        "第一次请求就收到了完整答复，看 status、answer、steps 和请求次数",
        expected=("completed", "你好，需要查哪个城市？", 1, 1),
        actual=(result.status, result.answer, result.steps, len(model.requests)),
    )
    assert_equal(
        "messages 的最后一条是模型的答复", expected=reply["message"], actual=result.messages[-1]
    )


def test_not_finished(agent: ModuleType) -> None:
    """回复被拒绝、被截断或结束原因不认识时停下，不执行工具，也不写进历史"""
    weather = call("w1", "get_weather", city="上海")
    cases: list[tuple[str, str, Reply]] = [
        ("refusal 字段有内容", "refused", text(None, refusal="不能帮忙")),
        ("被内容过滤", "refused", text("只写了一半", reason="content_filter")),
        ("文字写到一半被截断", "incomplete", text("上海今天", reason="length")),
        ("带着完整的调用，但整条回复被截断", "incomplete", request_tools(weather, reason="length")),
        ("结束原因不认识", "incomplete", request_tools(weather, reason="paused")),
        ("只有空白", "incomplete", text(" \n ")),
        ("说要调用工具，却没有调用", "incomplete", request_tools()),
        ("调用没有 ID", "incomplete", request_tools({**weather, "id": ""})),
        (
            "两个调用用了同一个 ID，结果没法对应",
            "incomplete",
            request_tools(weather, call("w1", "get_weather", city="北京")),
        ),
    ]
    for title, status, reply in cases:
        model = ScriptedModel(reply)
        result = run(agent, "查上海天气", model)
        assert_equal(
            f"{title}：看 status、answer 和请求次数",
            expected=(status, None, 1),
            actual=(result.status, result.answer, len(model.requests)),
        )
        assert_equal(
            f"{title}：历史停在用户的问题，这条回复放在 dropped 里",
            expected=(["system", "user"], reply),
            actual=([message["role"] for message in result.messages], result.dropped),
        )


def test_isolation(agent: ModuleType) -> None:
    """每次任务都从系统提示和自己的问题开始，互不混入"""
    model = ScriptedModel(text("给甲"), text("给乙"))
    first = run(agent, "任务甲", model)
    before = deepcopy(first.messages)
    run(agent, "任务乙", model)
    system = {"role": "system", "content": agent.INSTRUCTIONS}
    assert_equal(
        "复用同一个 model 跑两次，两次请求各自带的消息",
        expected=[
            [system, {"role": "user", "content": "任务甲"}],
            [system, {"role": "user", "content": "任务乙"}],
        ],
        actual=model.requests,
    )
    assert_equal("第二次运行之后，第一次的 messages", expected=before, actual=first.messages)


def test_every_call_has_result(agent: ModuleType) -> None:
    """同一条回复里的每个调用都有结果，按 ID 对应，紧跟在回复后面"""
    reply = request_tools(
        call("a9", "calculate_bill", unit_price="8.25", quantity=4),
        call("z2", "get_weather", city="成都"),
        call("b5", "get_weather", city="北京"),
        content="我来查一下。",
    )
    model = ScriptedModel(reply, text("查好了。"))
    result = run(agent, "查成都、北京，再算账", model)
    assert_equal(
        "三个调用在同一条回复里，只算一步，第二步收到答复",
        expected=("completed", 2),
        actual=(result.status, result.steps),
    )
    second = model.requests[1]
    assert_equal(
        "第二次请求的消息顺序",
        expected=["system", "user", "assistant", "tool", "tool", "tool"],
        actual=[message["role"] for message in second],
    )
    assert_equal(
        "每个 ID 对应的结果",
        expected={
            "a9": {"total": "33.00", "currency": "CNY"},
            "z2": {"city": "成都", "temperature_c": 18, "condition": "小雨"},
            "b5": {"city": "北京", "temperature_c": 15, "condition": "晴"},
        },
        actual=results_of(second),
    )

    def execute(name: str, arguments: str) -> dict[str, object]:
        return {"called": name, "with": arguments}

    model = ScriptedModel(request_tools(call("n1", "read_note", page=2)), text("读完了。"))
    result = run(agent, "读第二页", model, execute=execute)
    assert_equal(
        "调用方传了 execute，换上自己的工具：工具结果应来自它",
        expected={"n1": {"called": "read_note", "with": '{"page": 2}'}},
        actual=results_of(result.messages),
    )


def test_loop_keeps_history(agent: ModuleType) -> None:
    """模型继续提出调用时循环下去，每次请求都在上一次的消息后面追加"""
    first = request_tools(call("w1", "get_weather", city="北京"))
    # finish_reason 是 stop 但带着调用，也要执行
    second = request_tools(
        call("b1", "calculate_bill", unit_price="2.50", quantity=2), reason="stop"
    )
    model = ScriptedModel(first, second, text("北京晴，合计 5.00 元。"))
    result = run(agent, "北京天气与账单", model)
    assert_equal(
        "两轮工具调用之后收到答复",
        expected=("completed", "北京晴，合计 5.00 元。", 3),
        actual=(result.status, result.answer, result.steps),
    )
    for number, reply in ((2, first), (3, second)):
        previous, current = model.requests[number - 2], model.requests[number - 1]
        assert_equal(
            f"第 {number} 次请求的开头，应该是第 {number - 1} 次请求的全部消息",
            expected=previous,
            actual=current[: len(previous)],
        )
        assert_equal(
            f"第 {number} 次请求接着是模型的回复，整条原样，包括不认识的字段",
            expected=reply["message"],
            actual=current[len(previous)],
        )


def test_tool_failure(agent: ModuleType) -> None:
    """工具失败也回传一条结果，同一批的其他调用照常执行，循环继续"""
    model = ScriptedModel(
        request_tools(
            call("w1", "get_weather", city="杭州"),
            {"id": "w2", "type": "function", "function": {"name": "get_weather", "arguments": "{"}},
            call("s1", "save_note", note="x"),
            call("b1", "calculate_bill", unit_price="0.07", quantity=3),
        ),
        text("杭州查不到，合计 0.21 元。"),
    )
    result = run(agent, "杭州天气及账单", model)
    assert_equal(
        "三个调用失败之后仍然请求模型，由它决定怎么回答",
        expected=("completed", 2),
        actual=(result.status, len(model.requests)),
    )
    results = results_of(model.requests[1])
    assert_equal(
        "失败的调用各有一个错误码，算账照常完成",
        expected=("weather_unavailable", "invalid_json", "unknown_tool", "0.21"),
        actual=(
            error_code(results.get("w1")),
            error_code(results.get("w2")),
            error_code(results.get("s1")),
            results.get("b1", {}).get("total"),
        ),
    )


def test_step_limit(agent: ModuleType) -> None:
    """用完步数就停下，已执行的结果留在历史里；最后一步收到答复仍算完成"""
    for limit in (1, 2, 4):
        model = ScriptedModel(
            *(request_tools(call(f"w{i}", "get_weather", city="上海")) for i in range(6))
        )
        result = run(agent, "一直查天气", model, max_steps=limit)
        assert_equal(
            f"max_steps={limit}，模型每次都要调用工具：看 status、answer、steps 和请求次数",
            expected=("step_limit", None, limit, limit),
            actual=(result.status, result.answer, result.steps, len(model.requests)),
        )
        assert_equal(
            f"max_steps={limit}，留在历史里的工具结果",
            expected=[f"w{i}" for i in range(limit)],
            actual=list(results_of(result.messages)),
        )
    model = ScriptedModel(request_tools(call("w1", "get_weather", city="上海")), text("多云。"))
    result = run(agent, "查上海", model, max_steps=2)
    assert_equal(
        "max_steps=2，第二步正好收到答复",
        expected=("completed", "多云。"),
        actual=(result.status, result.answer),
    )
    unused = ScriptedModel()
    assert_raises(
        ValueError,
        lambda: agent.run_agent("查上海", unused, max_steps=0),
        note="max_steps=0 时一次请求都发不出去，应该直接报参数错误",
        seconds=3,
    )
    assert_equal("max_steps=0 时的请求次数", expected=0, actual=len(unused.requests))


def test_model_failure(agent: ModuleType, chat: ModuleType) -> None:
    """模型请求失败时返回 failed 和错误码，已有的历史不丢；没预料到的异常照常抛出"""
    broken = chat.ModelError("llm_rate_limited", "模型服务返回 HTTP 429", status=429)
    model = ScriptedModel(request_tools(call("w1", "get_weather", city="上海")), broken)
    result = run(agent, "查上海", model)
    assert_equal(
        "第二次请求抛出 ModelError：看 status、answer、steps 和错误码",
        expected=("failed", None, 2, "llm_rate_limited"),
        actual=(result.status, result.answer, result.steps, getattr(result.error, "code", None)),
    )
    assert_equal(
        "失败之前已经查到的天气还在历史里",
        expected=["system", "user", "assistant", "tool"],
        actual=[message["role"] for message in result.messages],
    )
    bug = ScriptedModel(KeyError("choices"))
    assert_raises(
        KeyError,
        lambda: agent.run_agent("查上海", bug),
        note="model 里抛出 KeyError，是程序写错了，不能当成模型请求失败",
        seconds=3,
    )


def test_follow_up(agent: ModuleType, chat: ModuleType) -> None:
    """带着上一次的历史接着问，模型接口照常接受"""
    with start_mock_llm() as server:
        model: Callable[..., Any] = chat.chat_model(server.base_url)
        first = call_within(
            lambda: agent.run_agent("查上海并算账 [[scenario:weather-budget]]", model, max_steps=2),
            seconds=8,
        )
        assert_equal("两步用完，任务还没做完", expected="step_limit", actual=first.status)
        before = deepcopy(first.messages)
        second = call_within(
            lambda: agent.run_agent(
                "再查一次，一起算 [[scenario:weather-and-bill]]", model, history=first.messages
            ),
            seconds=8,
        )
    assert_equal(
        "接着问的这一次（failed 说明模型服务拒绝了请求，多半是历史不合法）",
        expected=("completed", "上海多云，22°C。合计 0.30 CNY。"),
        actual=(second.status, second.answer),
    )
    assert_equal(
        "新的 messages 里有几条系统提示",
        expected=1,
        actual=sum(message["role"] == "system" for message in second.messages),
    )
    assert_equal(
        "新的 messages 是不是以上一次的全部消息开头",
        expected=True,
        actual=second.messages[: len(before)] == before,
    )
    assert_equal("传进去的 history 不被改动", expected=before, actual=first.messages)
