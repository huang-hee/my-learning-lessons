"""工具做到一半要用户确认：返回 input_required，客户端带着回答把同一个请求再发一次。"""

import hashlib
import hmac
import json
import secrets
import sys

import use_solution  # noqa: F401
from probe import envelope
from server import check_meta, finish
from transport import JsonObject, ProtocolError, answer

KEY = secrets.token_bytes(32)


def sign(text: str) -> str:
    return hmac.new(KEY, text.encode(), hashlib.sha256).hexdigest()


# region server
def ask_user(city: str, total: int) -> JsonObject:
    order = json.dumps({"city": city, "total": total}, ensure_ascii=False)
    schema = {"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"]}
    question = {"mode": "form", "message": f"订{city}的酒店，共 {total} 元？"}
    return {
        "resultType": "input_required",
        "inputRequests": {
            "confirm": {
                "method": "elicitation/create",
                "params": {**question, "requestedSchema": schema},
            }
        },
        "requestState": f"{sign(order)}.{order}",
    }


def book_hotel(method: str, params: JsonObject) -> JsonObject:
    check_meta(params)
    answers = params.get("inputResponses")
    if not isinstance(answers, dict):
        return finish(method, ask_user("杭州", 900))
    signature, _, order = str(params.get("requestState")).partition(".")
    if not hmac.compare_digest(signature, sign(order)):
        raise ProtocolError(-32602, "requestState 被改过")
    agreed = answers["confirm"] == {"action": "accept", "content": {"ok": True}}
    text = f"已预订，{json.loads(order)['total']} 元" if agreed else "用户没有同意，没有预订"
    return finish(method, {"content": [{"type": "text", "text": text}]})


# endregion server


# region client
def call(request_id: int, **more: object) -> JsonObject:
    meta = envelope() | {"io.modelcontextprotocol/clientCapabilities": {"elicitation": {}}}
    params = {"name": "book_hotel", "arguments": {}, **more, "_meta": meta}
    message = {"jsonrpc": "2.0", "id": request_id, "method": "tools/call", "params": params}
    reply = answer(book_hotel, json.dumps(message).encode(), sys.stderr)
    assert reply is not None
    return reply


def main() -> None:
    first = call(1)["result"]
    assert isinstance(first, dict)
    print(f"第 1 次：{first['resultType']}")
    print(f"  问用户：{first['inputRequests']['confirm']['params']['message']}")
    agreed = {"confirm": {"action": "accept", "content": {"ok": True}}}
    second = call(2, inputResponses=agreed, requestState=first["requestState"])["result"]
    assert isinstance(second, dict)
    print(f"第 2 次：{second['resultType']}，{second['content'][0]['text']}")
    cheaper = str(first["requestState"]).replace("900", "1")
    third = call(3, inputResponses=agreed, requestState=cheaper)
    print(f"把金额改成 1 再发：{json.dumps(third['error'], ensure_ascii=False)}")


# endregion client


if __name__ == "__main__":
    main()
