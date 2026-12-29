"""JSON-RPC 的外壳和 stdio 收发循环。课程写好的，不用改。"""

import json
import sys
import traceback
from collections.abc import Callable
from typing import BinaryIO, Never, TextIO

type JsonObject = dict[str, object]
type Handler = Callable[[str, JsonObject], JsonObject]


class ProtocolError(Exception):
    """请求本身有问题，用顶层 error 回答。"""

    def __init__(self, code: int, message: str, data: object = None) -> None:
        super().__init__(message)
        self.code = code
        self.data = data

    def payload(self) -> JsonObject:
        error: JsonObject = {"code": self.code, "message": str(self)}
        return error if self.data is None else {**error, "data": self.data}


def object_params(raw: object) -> JsonObject:
    if not isinstance(raw, dict):
        raise ProtocolError(-32602, "参数需要是对象")
    return dict(raw)


def reject_non_json(token: str) -> Never:
    raise ValueError(f"JSON 不支持 {token}")


# region answer
def answer(handle: Handler, line: bytes, diagnostics: TextIO) -> JsonObject | None:
    """一行输入对应的应答。通知不用回；认不出是谁发的请求，也没法回。"""
    try:
        message = json.loads(line.decode("utf-8"), parse_constant=reject_non_json)
        request_id = message.get("id")
    except (ValueError, RecursionError, AttributeError) as error:
        print(f"丢弃一行，不是 JSON 对象：{error}", file=diagnostics)
        return None
    if type(request_id) is not int and not isinstance(request_id, str):
        return None

    reply: JsonObject = {"jsonrpc": "2.0", "id": request_id}
    try:
        method = message.get("method")
        if message.get("jsonrpc") != "2.0" or not isinstance(method, str):
            raise ProtocolError(-32600, "不是 JSON-RPC 2.0 的请求")
        result = handle(method, object_params(message.get("params", {})))
        json.dumps(result)
        return {**reply, "result": result}
    except ProtocolError as error:
        return {**reply, "error": error.payload()}
    except Exception:
        traceback.print_exc(file=diagnostics)
        return {**reply, "error": {"code": -32603, "message": "服务内部错误"}}


# endregion answer


# region serve
def serve(handle: Handler, source: BinaryIO, output: BinaryIO, diagnostics: TextIO) -> None:
    for line in source:
        reply = answer(handle, line, diagnostics)
        if reply is not None:
            text = json.dumps(reply, ensure_ascii=False)
            output.write(text.encode("utf-8", errors="backslashreplace") + b"\n")
            output.flush()


# endregion serve


def run(handle: Handler) -> None:
    serve(handle, sys.stdin.buffer, sys.stdout.buffer, sys.stderr)
