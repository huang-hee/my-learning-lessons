"""同一份 Schema 发给两家接口，两种响应再变回同一种 ModelReply。响应按文档的格式手写，不发请求。"""

from typing import Any

from chat_http import to_reply
from use_solution import ticket_router

ModelReply = ticket_router.ModelReply


# region anthropic-request
def anthropic_request(ticket: str) -> dict[str, Any]:
    system, *messages = ticket_router.build_messages(ticket)
    return {
        "model": "<模型名>",
        "max_tokens": 1000,
        "system": system["content"],
        "messages": messages,
        "output_config": {
            "format": {
                "type": "json_schema",
                "schema": ticket_router.TicketRoute.model_json_schema(),
            }
        },
    }


# endregion anthropic-request


# region anthropic-reply
FINISH = {"end_turn": "stop", "max_tokens": "length", "model_context_window_exceeded": "length"}


def from_anthropic(body: dict[str, Any]) -> Any:
    reason = body["stop_reason"]
    text = "".join(block["text"] for block in body["content"] if block["type"] == "text")
    if reason == "refusal":
        return ModelReply(text=None, finish_reason="stop", refusal=text or "模型拒绝了这次请求")
    return ModelReply(text=text, finish_reason=FINISH.get(reason, reason))


# endregion anthropic-reply


GOOD = '{"category":"access","evidence":"验证码收不到"}'
CUT = '{"category":"acc'


def chat(finish: str, text: str | None, refusal: str | None = None) -> dict[str, Any]:
    message = {"role": "assistant", "content": text, "refusal": refusal}
    return {"choices": [{"index": 0, "message": message, "finish_reason": finish}]}


def claude(stop: str, *texts: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text} for text in texts], "stop_reason": stop}


def brief(reply: Any) -> str:
    return f"{reply.finish_reason}，text={reply.text!r}，refusal={reply.refusal!r}"


if __name__ == "__main__":
    chat_format = ticket_router.build_response_format()
    print("Chat Completions 顶层字段：model, messages, response_format")
    print(f"  response_format.json_schema 的键：{list(chat_format['json_schema'])}")
    request = anthropic_request("无法登录")
    print(f"Anthropic Messages 顶层字段：{', '.join(request)}")
    print(f"  output_config.format 的键：{list(request['output_config']['format'])}")
    same = chat_format["json_schema"]["schema"] == request["output_config"]["format"]["schema"]
    print(f"  两边是同一份 Schema：{same}")

    print("响应变成 ModelReply")
    samples = (
        ("正常结束", chat("stop", GOOD), claude("end_turn", GOOD)),
        ("写到上限", chat("length", CUT), claude("max_tokens", CUT)),
        ("拒绝", chat("stop", None, "我不能处理。"), claude("refusal")),
        ("没匹配上 Schema", None, claude("schema_enforcement_failed", CUT)),
    )
    for label, chat_body, claude_body in samples:
        if chat_body is not None:
            print(f"  {label}｜OpenAI：{brief(to_reply(chat_body, ModelReply))}")
        print(f"  {label}｜Anthropic：{brief(from_anthropic(claude_body))}")
