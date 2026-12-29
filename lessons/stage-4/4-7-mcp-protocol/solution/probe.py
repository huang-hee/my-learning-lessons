"""一个很小的 MCP 客户端：启动服务，逐行收发，把流量打印出来。课程写好的，不用改。"""

import json
import subprocess
import sys
import threading
from itertools import count
from pathlib import Path
from queue import Empty, Queue
from typing import Self

from transport import JsonObject

VERSION = "2026-07-28"
SERVER = Path(__file__).with_name("server.py")
TIMEOUT = 10


# region envelope
def envelope(version: str = VERSION) -> JsonObject:
    """每个请求都要带的 _meta。"""
    return {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": {"name": "lesson-probe", "version": "1.0.0"},
    }


# endregion envelope


def brief(message: JsonObject, full: bool) -> str:
    """打印用的文字。_meta 每条都差不多，看过一次之后只留省略号。"""
    shown = dict(message)
    for part in ("params", "result"):
        body = shown.get(part)
        if not full and isinstance(body, dict) and "_meta" in body:
            shown[part] = {**body, "_meta": "…"}
    return json.dumps(shown, ensure_ascii=False)


class Probe:
    # region open
    def __init__(self, command: list[str] | None = None, *, quiet: bool = False) -> None:
        self.quiet = quiet
        self.ids = count(1)
        self.lines: Queue[bytes] = Queue()
        self.process = subprocess.Popen(
            command or [sys.executable, str(SERVER)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        threading.Thread(target=self.read, daemon=True).start()

    def read(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            self.lines.put(line)
        self.lines.put(b"")

    # endregion open

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    # region ask
    def send(self, line: bytes) -> None:
        assert self.process.stdin is not None
        self.process.stdin.write(line + b"\n")
        self.process.stdin.flush()

    def receive(self, request_id: object, full: bool = False) -> JsonObject:
        try:
            line = self.lines.get(timeout=TIMEOUT)
        except Empty:
            raise SystemExit("等不到应答。检查服务有没有写换行、有没有刷新 stdout。") from None
        if not line:
            raise SystemExit("服务在回答之前就退出了，看上面标准错误里的报错。")
        try:
            reply = json.loads(line)
        except ValueError:
            shown = line.decode("utf-8", "replace").rstrip()
            raise SystemExit(f"stdout 里混进了不是协议消息的一行：{shown}") from None
        if not self.quiet:
            print(f"← {brief(reply, full)}", flush=True)
        if reply.get("id") != request_id:
            raise SystemExit(f"这条应答对不上请求 {request_id}")
        return dict(reply)

    def ask(
        self, method: str, *, meta: JsonObject | None = None, full: bool = False, **params: object
    ) -> JsonObject:
        request_id = next(self.ids)
        body = {**params, "_meta": envelope() if meta is None else meta}
        message: JsonObject = {
            "jsonrpc": "2.0",
            "id": request_id,
            "method": method,
            "params": body,
        }
        if not self.quiet:
            print(f"→ {brief(message, full)}", flush=True)
        self.send(json.dumps(message, ensure_ascii=False).encode("utf-8"))
        return self.receive(request_id, full)

    # endregion ask

    # region close
    def close(self) -> int:
        assert self.process.stdin is not None
        self.process.stdin.close()
        try:
            return self.process.wait(TIMEOUT)
        except subprocess.TimeoutExpired:
            self.process.terminate()
        try:
            return self.process.wait(TIMEOUT)
        except subprocess.TimeoutExpired:
            self.process.kill()
            return self.process.wait()

    # endregion close
