from __future__ import annotations

import json
from collections import deque
from copy import deepcopy
from functools import partial
from typing import TYPE_CHECKING, cast

from lesson_kit import assert_equal, assert_raises, call_within, import_target, start_mock_llm

if TYPE_CHECKING:
    from chat import ChatMessage, Choice, Model, ToolCall
    from conftest import Runner


def text(content: str, *, reason: str = "stop") -> Choice:
    return {"message": {"role": "assistant", "content": content}, "finish_reason": reason}


def weather(call_id: str, city: str) -> ToolCall:
    return {
        "id": call_id,
        "type": "function",
        "function": {"name": "get_weather", "arguments": json.dumps({"city": city})},
    }


def bill(call_id: str, unit_price: str, quantity: int) -> ToolCall:
    return {
        "id": call_id,
        "type": "function",
        "function": {
            "name": "calculate_bill",
            "arguments": json.dumps({"unit_price": unit_price, "quantity": quantity}),
        },
    }


def request_tools(*calls: ToolCall, content: str | None = None) -> Choice:
    return {
        "message": {"role": "assistant", "content": content, "tool_calls": list(calls)},
        "finish_reason": "tool_calls",
    }


class ScriptedModel:
    def __init__(self, *replies: Choice) -> None:
        self.replies = deque(replies)
        self.requests: list[list[ChatMessage]] = []

    def __call__(self, messages: list[ChatMessage]) -> Choice:
        self.requests.append(deepcopy(messages))
        return self.replies.popleft() if self.replies else text("备用回复")


def observations(messages: list[ChatMessage]) -> dict[str, object]:
    result: dict[str, object] = {}
    for message in messages:
        if message["role"] != "tool":
            continue
        content = message["content"]
        if not isinstance(content, str):
            assert_equal("工具消息的 content 应该是 JSON 字符串", expected="文本", actual=content)
            continue
        result[message["tool_call_id"]] = json.loads(content)
    return result


def test_direct_answer(run_agent: Runner) -> None:
    """模型直接给出完整答复时立即结束，并保留答复"""
    reply = text("北京天气需要查询后才能回答。")
    model = ScriptedModel(reply)
    run = call_within(lambda: run_agent("能直接回答吗？", model), seconds=2)
    assert_equal(
        "第一轮已经给出完整答复",
        expected=("completed", reply["message"]["content"], 1, 1),
        actual=(run.status, run.answer, run.steps, len(model.requests)),
    )
    assert_equal(
        "保留模型给的最终 assistant 消息",
        expected=[{"role": "user", "content": "能直接回答吗？"}, reply["message"]],
        actual=run.messages,
    )


def test_incomplete(run_agent: Runner) -> None:
    """遇到截断、空答复或没有调用明细的工具请求时标记未完成"""
    truncated_call = weather("partial-weather", "北京")
    truncated_call["function"]["arguments"] = '{"city":'
    truncated_batch = request_tools(truncated_call)
    truncated_batch["finish_reason"] = "length"
    for reply, limit in (
        (text("答复只写到一半", reason="length"), 1),
        (truncated_batch, 5),
        (text(" \n "), 5),
        (request_tools(), 5),
    ):
        expected_history = [{"role": "user", "content": "请答复"}, deepcopy(reply["message"])]
        model = ScriptedModel(reply)
        run = call_within(partial(run_agent, "请答复", model, max_steps=limit), seconds=2)
        assert_equal(
            f"上限为 {limit} 步，结束原因为 {reply['finish_reason']}，应在本轮标记未完成",
            expected=("incomplete", None, 1, 1),
            actual=(run.status, run.answer, run.steps, len(model.requests)),
        )
        assert_equal(
            "保留原始 assistant 回复，未完成时不追加工具结果",
            expected=expected_history,
            actual=run.messages,
        )


def test_isolation(run_agent: Runner) -> None:
    """每次任务都从自己的用户消息开始，互不混入历史"""
    model = ScriptedModel(text("给第一位用户"), text("给第二位用户"))
    first_run = call_within(lambda: run_agent("任务甲", model), seconds=2)
    first_history = deepcopy(first_run.messages)
    call_within(lambda: run_agent("任务乙", model), seconds=2)
    assert_equal(
        "复用同一个模型，两次运行仍只发送各自的用户消息",
        expected=[
            [{"role": "user", "content": "任务甲"}],
            [{"role": "user", "content": "任务乙"}],
        ],
        actual=model.requests,
    )
    assert_equal(
        "完成后的第一份记录不会随第二次运行变化",
        expected=first_history,
        actual=first_run.messages,
    )


def test_group_results(run_agent: Runner) -> None:
    """回传整条 assistant 工具请求和同轮每个工具按调用 ID 对应的结果"""
    reply = request_tools(
        bill("a9", "8.25", 4),
        weather("z2", "成都"),
        weather("biu5", "北京"),
        content="我来查一下。",
    )
    model = ScriptedModel(reply, text("已经查询。"))
    run = call_within(lambda: run_agent("成都天气和合计费用", model, max_steps=2), seconds=2)
    assert_equal(
        "同批三次工具调用只占一步，第二步还能请求模型并完成",
        expected=("completed", 2, 2),
        actual=(run.status, run.steps, len(model.requests)),
    )
    history = model.requests[1]
    assert_equal(
        "第二轮带上原用户消息、完整 assistant 消息及同轮三条工具消息",
        expected=(["user", "assistant", "tool", "tool", "tool"], reply["message"]),
        actual=([message["role"] for message in history], history[1] if len(history) > 1 else None),
    )
    assert_equal(
        "有普通文字的工具请求也要执行，结果使用真实调用 ID",
        expected={
            "a9": {"total": "33.00", "currency": "CNY"},
            "z2": {"city": "成都", "temperature_c": 18, "condition": "小雨"},
            "biu5": {"city": "北京", "temperature_c": 15, "condition": "晴"},
        },
        actual=observations(history),
    )


def test_model_rounds(run_agent: Runner) -> None:
    """模型根据工具结果继续调用时，下一轮保留之前所有消息"""
    first = request_tools(weather("weather-in-beijing", "北京"))
    second = request_tools(bill("budget-for-two", "2.50", 2))
    model = ScriptedModel(first, second, text("北京晴，合计 5.00 CNY。"))
    run = call_within(lambda: run_agent("北京天气与账单", model), seconds=2)
    assert_equal(
        "完成一组工具请求后如果模型又要调用工具，Agent 应继续",
        expected=("completed", "北京晴，合计 5.00 CNY。", 3, 3),
        actual=(run.status, run.answer, run.steps, len(model.requests)),
    )
    second_request, third_request = model.requests[1:]
    assert_equal(
        "第三轮包含第二轮请求里的全部消息及追加的一组记录",
        expected=(second_request, second["message"], "budget-for-two"),
        actual=(third_request[:-2], third_request[-2], third_request[-1].get("tool_call_id")),
    )
    assert_equal(
        "返回的任务记录含最终 assistant 回复",
        expected=[*third_request, text("北京晴，合计 5.00 CNY。")["message"]],
        actual=run.messages,
    )


def test_tool_failure(run_agent: Runner) -> None:
    """工具失败也按调用 ID 回传，同轮正常工具仍有结果"""
    model = ScriptedModel(
        request_tools(weather("unknown", "虚构城"), bill("ok", "0.07", 3)),
        text("没有查到天气，合计 0.21 CNY。"),
    )
    run = call_within(lambda: run_agent("虚构城天气及账单", model), seconds=2)
    assert_equal("天气查无记录后仍让模型处理本轮结果", expected=2, actual=len(model.requests))
    results = observations(model.requests[1])
    error = results.get("unknown")
    details = error.get("error") if isinstance(error, dict) else None
    code = details.get("code") if isinstance(details, dict) else None
    assert_equal(
        "天气失败和正常账单分别记录在自己的工具调用下",
        expected=("weather_unavailable", {"total": "0.21", "currency": "CNY"}),
        actual=(code, results.get("ok")),
    )
    assert_equal("模型随后给出答复", expected="completed", actual=run.status)


def test_limit_exhausted(run_agent: Runner) -> None:
    """到达步数上限就结束，不再请求模型，并保留已执行的工具结果"""
    calls = [request_tools(weather(f"weather-{i}", "上海")) for i in range(5)]
    for limit in (2, 4, 0):
        model = ScriptedModel(*calls)
        run = call_within(partial(run_agent, "连续查询天气", model, max_steps=limit), seconds=2)
        assert_equal(
            f"max_steps={limit} 时按模型请求计步",
            expected=("step_limit", None, limit, limit),
            actual=(run.status, run.answer, run.steps, len(model.requests)),
        )
        assert_equal(
            "用完最后一步也保留本轮工具结果",
            expected={f"weather-{i}" for i in range(limit)},
            actual=set(observations(run.messages)),
        )
    model = ScriptedModel()
    call_within(
        lambda: assert_raises(
            ValueError,
            lambda: run_agent("天气", model, max_steps=-1),
            note="max_steps 小于 0 时给出参数错误",
        ),
        seconds=2,
    )
    assert_equal("负数不是有效上限", expected=[], actual=model.requests)


def test_final_allowed_step(run_agent: Runner) -> None:
    """最后允许的一步收到完整答复时仍算完成"""
    with start_mock_llm() as server:
        model = cast("Model", import_target("chat").mock_model(server.base_url))
        run = call_within(
            lambda: run_agent(
                "查上海天气并算三件商品 [[scenario:weather-budget]]", model, max_steps=3
            ),
            seconds=8,
        )
    assert_equal(
        "三次真实本地请求的第三次已经收齐答复",
        expected=("completed", "上海多云，三件商品合计 0.30 元。", 3),
        actual=(run.status, run.answer, run.steps),
    )
