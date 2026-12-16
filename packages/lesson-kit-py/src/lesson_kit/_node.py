"""运行仓库里的 Node 看护进程（临时服务、模拟模型），按行交换 JSON。

看护进程靠标准输入关闭得知调用方不在了：本进程正常退出、被 Ctrl+C、被强制结束时，
操作系统都会关掉这根管道，它随后自己收尾（停服务、删临时目录）。所以标准输入一直由本进程持有。
"""

import json
import subprocess
import threading
from collections.abc import Sequence
from typing import Any

from lesson_kit import _cleanup, _spawn
from lesson_kit._repo import node_executable, repo_root

# 关掉标准输入后等看护进程收尾的最长时间；收尾本身有各自的超时，这里只防万一
STOP_TIMEOUT = 60.0
REQUEST_TIMEOUT = 60.0


class NodeChild:
    def __init__(self, args: Sequence[str]) -> None:
        self._process = _spawn.popen(
            [node_executable(), *args], cwd=repo_root(), env=None, stdin=subprocess.PIPE
        )
        self.pid = self._process.pid
        self._lock = threading.Condition()
        self._first: dict[str, Any] | None = None
        self._replies: dict[int, dict[str, Any]] = {}
        self._stderr_tail = ""
        self._eof = False
        self._next_id = 0
        self._stopped = False
        threading.Thread(target=self._read_stdout, name="lesson-kit-node", daemon=True).start()
        threading.Thread(target=self._read_stderr, name="lesson-kit-node-err", daemon=True).start()
        self._handle = _cleanup.register(self.stop, self.abandon)

    def _read_stdout(self) -> None:
        assert self._process.stdout is not None
        for raw in self._process.stdout:
            try:
                message = json.loads(raw.decode("utf-8", errors="replace"))
            except ValueError:
                continue
            if not isinstance(message, dict):
                continue
            with self._lock:
                if self._first is None:
                    self._first = message
                else:
                    self._replies[int(message.get("id", 0))] = message
                self._lock.notify_all()
        with self._lock:
            self._eof = True
            self._lock.notify_all()

    def _read_stderr(self) -> None:
        assert self._process.stderr is not None
        for raw in self._process.stderr:
            with self._lock:
                self._stderr_tail = (self._stderr_tail + raw.decode("utf-8", "replace"))[-8000:]

    @property
    def stderr_tail(self) -> str:
        return self._stderr_tail.strip()

    def first_line(self, timeout: float) -> dict[str, Any] | None:
        """第一行 JSON；看护进程先退出了或超时返回 None。"""
        with self._lock:
            self._lock.wait_for(lambda: self._first is not None or self._eof, timeout)
            return self._first

    def request(self, op: str, **args: object) -> dict[str, Any]:
        """发一个请求，等它的回复；失败时抛出 RuntimeError，文字是看护进程给的原因。"""
        stdin = self._process.stdin
        with self._lock:
            if self._stopped or self._eof or stdin is None:
                raise RuntimeError(f"服务已经结束：{self.stderr_tail}")
            self._next_id += 1
            request_id = self._next_id
            try:
                stdin.write((json.dumps({**args, "id": request_id, "op": op}) + "\n").encode())
                stdin.flush()
            except OSError as error:
                raise RuntimeError(f"服务已经结束：{self.stderr_tail}") from error
            done = self._lock.wait_for(
                lambda: request_id in self._replies or self._eof, REQUEST_TIMEOUT
            )
            reply = self._replies.pop(request_id, None)
        if reply is None:
            reason = "看护进程退出了" if done else f"{REQUEST_TIMEOUT:g} 秒没有回复"
            raise RuntimeError(f"{op} 没有完成：{reason}。{self.stderr_tail}")
        if reply.get("ok") is not True:
            raise RuntimeError(str(reply.get("error", "看护进程没有说明原因")))
        return reply

    def abandon(self) -> None:
        """只关掉标准输入、不等：本进程马上要被结束，看护进程自己收尾。"""
        stdin = self._process.stdin
        if stdin is not None:
            try:
                stdin.close()
            except OSError:
                pass

    def stop(self) -> None:
        """关掉标准输入，等看护进程收尾退出；等太久时结束它所在的整组。可以重复调用。"""
        with self._lock:
            if self._stopped:
                return
            self._stopped = True
        _cleanup.unregister(self._handle)
        stdin = self._process.stdin
        if stdin is not None:
            try:
                stdin.close()
            except OSError:
                pass
        try:
            self._process.wait(STOP_TIMEOUT)
        except subprocess.TimeoutExpired:
            _spawn.kill_tree(self._process)
