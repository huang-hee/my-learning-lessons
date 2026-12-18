"""本节的 JSON-RPC 外壳和 stdio 收发循环。"""

import json
import sys
from collections.abc import Callable
from io import TextIOWrapper
from typing import Never, TextIO

type JsonObject = dict[str, object]
type Handler = Callable[[str, JsonObject, bool], JsonObject | None]


class ProtocolError(Exception):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


def object_params(raw: object) -> JsonObject:
    if not isinstance(raw, dict):
        raise ProtocolError(-32602, "参数需要是对象")
    return dict(raw)


def error_reply(request_id: str | int, error: ProtocolError) -> JsonObject:
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": error.code, "message": str(error)},
    }


def reject_non_json(token: str) -> Never:
    raise ValueError(f"JSON 不支持 {token}")


# region wire


def serve(handle: Handler, source: TextIO, output: TextIO, diagnostics: TextIO) -> None:
    for line in source:
        try:
            message = object_params(json.loads(line, parse_constant=reject_non_json))
            method = message.get("method")
            request_id = message.get("id")
            is_notification = "id" not in message
            if message.get("jsonrpc") != "2.0" or not isinstance(method, str):
                raise ValueError("缺少版本或方法名")
            if not is_notification and (
                type(request_id) is not int and not isinstance(request_id, str)
            ):
                raise ValueError("请求 id 必须是整数或字符串")
        except (ValueError, ProtocolError) as error:
            print(f"丢弃无法识别的消息：{error}", file=diagnostics)
            continue

        try:
            result = handle(method, object_params(message.get("params", {})), is_notification)
        except ProtocolError as error:
            if isinstance(request_id, (int, str)):
                print(
                    json.dumps(error_reply(request_id, error), ensure_ascii=False),
                    file=output,
                    flush=True,
                )
            continue
        if isinstance(request_id, (int, str)):
            reply = {"jsonrpc": "2.0", "id": request_id, "result": result}
            print(json.dumps(reply, ensure_ascii=False), file=output, flush=True)


# endregion wire


def run(handle: Handler) -> None:
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if isinstance(stream, TextIOWrapper):
            stream.reconfigure(encoding="utf-8")
    serve(handle, sys.stdin, sys.stdout, sys.stderr)
