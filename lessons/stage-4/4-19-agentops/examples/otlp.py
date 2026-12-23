"""把步骤换成 OTLP 的 JSON。只打印，不发给任何服务。"""

import asyncio
import json
from collections.abc import Sequence

import use_solution  # noqa: F401
from agent import run_traced
from pretend import PROMPTS, PromptCache, SlowDesk, mock_url, new_run, pretend
from state import Limits
from tracing import Span

# region names
# 标准里的名字只写在这一处。约定改了名，只改这里
OPERATION = "gen_ai.operation.name"
AGENT = "gen_ai.agent.name"
PROVIDER = "gen_ai.provider.name"
TOOL_NAME = "gen_ai.tool.name"
CALL_ID = "gen_ai.tool.call.id"
INPUT = "gen_ai.usage.input_tokens"
CACHE_READ = "gen_ai.usage.cache_read.input_tokens"
CACHE_WRITE = "gen_ai.usage.cache_write.input_tokens"
OUTPUT = "gen_ai.usage.output_tokens"
FINISH = "gen_ai.response.finish_reasons"
METHOD = "http.request.method"
RESEND = "http.request.resend_count"
ERROR = "error.type"
RUN_ID = "app.run_id"  # 标准里没有对应的，自己起名，前面加上自己的前缀

INTERNAL, CLIENT = 1, 3  # SpanKind，OTLP 的 JSON 里枚举只能写数字
STATUS_ERROR = 2
# endregion names


# region convert
def attribute(key: str, value: str | int | list[str]) -> dict[str, object]:
    """字符串、整数、列表的写法不同。64 位整数在 JSON 里写成字符串。"""
    if isinstance(value, list):
        values = [{"stringValue": item} for item in value]
        return {"key": key, "value": {"arrayValue": {"values": values}}}
    kind = "stringValue" if isinstance(value, str) else "intValue"
    return {"key": key, "value": {kind: str(value)}}


def convert(step: Span, spans: Sequence[Span]) -> dict[str, object]:
    fields: dict[str, str | int | list[str]] = {RUN_ID: step.run_id}
    name, kind = f"{step.kind} {step.name}", INTERNAL
    if step.kind == "run":
        name = f"invoke_agent {step.name}"
        fields |= {OPERATION: "invoke_agent", AGENT: step.name}
    elif step.kind == "tool":
        name = f"execute_tool {step.name}"
        fields |= {OPERATION: "execute_tool", TOOL_NAME: step.name}
        fields[CALL_ID] = str(step.attributes["call_id"])
    elif step.kind == "model":  # 标准里用量记在这一层，把下面几次请求的加起来
        name, kind = "chat", CLIENT
        fields |= {OPERATION: "chat", PROVIDER: "mock"}
        inner = [child for child in spans if child.parent_id == step.span_id]
        for ours, theirs in (
            ("input_tokens", INPUT),
            ("cached_tokens", CACHE_READ),
            ("cache_write_tokens", CACHE_WRITE),
            ("output_tokens", OUTPUT),
        ):
            found = [child.attributes[ours] for child in inner if ours in child.attributes]
            if found:  # 一次都没有上报时不写，不能写 0
                fields[theirs] = sum(map(int, found))
        reasons = [str(child.attributes.get("finish_reason", "")) for child in inner]
        if reasons and reasons[-1]:
            fields[FINISH] = reasons[-1:]
    elif step.kind == "request":  # 一次 HTTP 请求
        name, kind = "POST", CLIENT
        fields[METHOD] = "POST"
        if (attempt := int(step.attributes["attempt"])) > 1:
            fields[RESEND] = attempt - 1  # 第几次重发，第一次不写
    if step.error:
        fields[ERROR] = step.error
    started = round(step.started_at_ms * 1_000_000)
    return {
        "traceId": step.trace_id,
        "spanId": step.span_id,
        **({"parentSpanId": step.parent_id} if step.parent_id else {}),
        "name": name,
        "kind": kind,
        "startTimeUnixNano": str(started),
        "endTimeUnixNano": str(started + round(step.duration_ms * 1_000_000)),
        "attributes": [attribute(key, value) for key, value in fields.items()],
        **({"status": {"code": STATUS_ERROR}} if step.status == "error" else {}),
    }


def to_otlp(spans: Sequence[Span]) -> dict[str, object]:
    service = {"attributes": [attribute("service.name", "office-agent")]}
    scope = {"scope": {"name": "lesson.tracing"}, "spans": [convert(s, spans) for s in spans]}
    return {"resourceSpans": [{"resource": service, "scopeSpans": [scope]}]}


# endregion convert


async def main(url: str) -> None:
    spans: list[Span] = []
    run = new_run("上海今天天气怎么样？", "prompt-v1")
    model = pretend(url, PROMPTS["prompt-v1"], stumbles=["server-error"], cache=PromptCache())
    await run_traced(run, model, SlowDesk(), Limits(), spans.extend)
    whole = to_otlp(spans)
    print(f"{len(spans)} 个步骤，整份 {len(json.dumps(whole))} 字节。其中一次模型询问：")
    asked = next(step for step in spans if step.kind == "model")
    resent = next(step for step in spans if step.attributes.get("attempt") == 2)
    print(json.dumps(convert(asked, spans), ensure_ascii=False, indent=1))
    print("重发的那次请求，attributes 是：")
    print(json.dumps(convert(resent, spans)["attributes"], ensure_ascii=False, indent=1))


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
