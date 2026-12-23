"""在子进程里运行 Python：起进程、等就绪、收输出、发信号、到时结束，判题结束或中断后不留进程。"""

import codecs
import os
import re
import subprocess
import sys
import threading
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from types import TracebackType
from typing import IO, Self

from lesson_kit import _cleanup, _logged, _spawn
from lesson_kit._describe import short
from lesson_kit._errors import JudgeFailure, explain
from lesson_kit._repo import shown_path
from lesson_kit._target import target_dir_or_none

# 每个流最多保留这么多字符（只留最后的部分）：被测代码打印大量输出时内存不会一直涨
OUTPUT_LIMIT = 1_000_000
# 说明里附带的输出行数
TAIL_LINES = 5


class _Stream:
    """在后台线程里不停地读一个管道：子进程不会因为管道写满而卡住。"""

    def __init__(self, pipe: IO[bytes], changed: threading.Condition) -> None:
        self._pipe = pipe
        self._changed = changed
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._text = ""
        self.dropped = 0
        self.closed = False
        self._thread = threading.Thread(target=self._read, name="lesson-kit-output", daemon=True)
        self._thread.start()

    def _read(self) -> None:
        read = getattr(self._pipe, "read1", self._pipe.read)
        while True:
            try:
                chunk: bytes = read(65536)
            except (OSError, ValueError):
                chunk = b""
            text = self._decoder.decode(chunk, final=not chunk)
            with self._changed:
                self._text += text
                if len(self._text) > OUTPUT_LIMIT:
                    cut = len(self._text) - OUTPUT_LIMIT
                    self.dropped += cut
                    self._text = self._text[cut:]
                if not chunk:
                    self.closed = True
                self._changed.notify_all()
            if not chunk:
                return

    @property
    def text(self) -> str:
        return self._text

    def join(self, timeout: float) -> None:
        self._thread.join(timeout)


def _child_env(env: Mapping[str, str | None] | None) -> dict[str, str]:
    merged = dict(os.environ)
    # 输出不攒在缓冲区里，等就绪时马上看得到；输入输出统一 UTF-8（Windows 上 3.15 之前默认不是）
    merged.setdefault("PYTHONUNBUFFERED", "1")
    merged.setdefault("PYTHONUTF8", "1")
    for key, value in (env or {}).items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    return merged


_TRACEBACK_FILE = re.compile(r'File "([^"]+)", line (\d+)')


def _crash(stderr: str) -> str | None:
    """子进程以未处理的异常退出时，从标准错误里取出异常那一行和学习者代码里的位置。"""
    _, stderr = _logged.split(stderr)
    if "Traceback (most recent call last)" not in stderr:
        return None
    block = stderr[stderr.rindex("Traceback (most recent call last)") :]
    lines = [line for line in block.splitlines() if line.strip()]
    if not lines:
        return None
    last = lines[-1].strip()
    target = target_dir_or_none()
    where = ""
    for match in reversed(list(_TRACEBACK_FILE.finditer(block))):
        path = Path(match.group(1))
        if target is not None and path.resolve().is_relative_to(target):
            where = f"（{shown_path(path)} 第 {match.group(2)} 行）"
            break
    return f"抛出了 {short(last, 200)}{where}"


class PythonProcess:
    """start_python 返回的子进程。用 with 时退出块就 stop()。"""

    def __init__(
        self,
        args: Sequence[str],
        *,
        cwd: str | Path | None,
        env: Mapping[str, str | None] | None,
        input: str | None = None,
    ) -> None:
        self.args = list(args)
        self._changed = threading.Condition()
        self._process = _spawn.popen(
            [sys.executable, *self.args],
            cwd=cwd,
            env=_child_env(env),
            stdin=subprocess.PIPE if input is not None else subprocess.DEVNULL,
        )
        self.pid = self._process.pid
        assert self._process.stdout is not None and self._process.stderr is not None
        self._out = _Stream(self._process.stdout, self._changed)
        self._err = _Stream(self._process.stderr, self._changed)
        self._finished = False
        self._handle = _cleanup.register(self.kill)
        if input is not None:
            stdin = self._process.stdin
            assert stdin is not None
            threading.Thread(
                target=self._feed,
                args=(stdin, input.encode()),
                name="lesson-kit-input",
                daemon=True,
            ).start()

    @staticmethod
    def _feed(stdin: IO[bytes], data: bytes) -> None:
        try:
            stdin.write(data)
            stdin.close()
        except OSError:
            pass  # 子进程没读完就退出了

    @property
    def command(self) -> str:
        """给学习者看的命令，如「python -m consumer」。"""
        return " ".join(["python", *self.args])

    @property
    def stdout(self) -> str:
        """到目前为止的标准输出（太多时只留最后约 100 万个字符）。"""
        return self._out.text

    @property
    def stderr(self) -> str:
        return self._err.text

    @property
    def returncode(self) -> int | None:
        """还在运行时是 None；macOS / Linux 上被信号结束时是负的信号编号。"""
        return self._process.poll()

    def _tail(self) -> str:
        crash = _crash(self.stderr) if self.returncode is not None else None
        if crash is not None:
            return crash
        text = (self.stdout + "\n" + self.stderr).strip()
        lines = [line.strip() for line in text.splitlines() if line.strip()][-TAIL_LINES:]
        return "最后的输出：" + short(" ｜ ".join(lines), 300) if lines else "没有任何输出"

    def wait_for(self, pattern: str | re.Pattern[str], *, timeout: float = 10.0) -> re.Match[str]:
        """等到标准输出或标准错误里出现 pattern（正则表达式），返回匹配结果，常用来等「就绪」。

        进程先退出了、或超过 timeout 秒还没出现时，结束进程并以三段式说明失败。
        """
        __tracebackhide__ = True
        regex = re.compile(pattern) if isinstance(pattern, str) else pattern
        deadline = time.monotonic() + timeout
        with self._changed:
            while True:
                for text in (self._out.text, self._err.text):
                    found = regex.search(text)
                    if found is not None:
                        return found
                exited = self._out.closed and self._err.closed and self.returncode is not None
                remaining = deadline - time.monotonic()
                if exited or remaining <= 0:
                    break
                self._changed.wait(min(remaining, 0.1))
        if exited:
            code = self.returncode
            failure = explain(
                f"{self.command} 还没输出「{regex.pattern}」就退出了",
                expected=f"输出「{regex.pattern}」",
                actual=f"退出码 {code}，{self._tail()}",
            )
        else:
            failure = explain(
                f"{self.command} 运行了 {timeout:g} 秒还没输出「{regex.pattern}」："
                "可能卡住了，或者没有打印就绪信息",
                expected=f"{timeout:g} 秒内输出「{regex.pattern}」",
                actual=f"一直没有，{self._tail()}",
            )
        self.kill()
        raise JudgeFailure(failure)

    def wait(self, timeout: float) -> int:
        """等进程退出，返回退出码；超过 timeout 秒还没退出时结束它，以三段式说明失败。"""
        __tracebackhide__ = True
        try:
            code = self._process.wait(timeout)
        except subprocess.TimeoutExpired:
            tail = self._tail()
            self.kill()
            raise JudgeFailure(
                explain(
                    f"{self.command} 超过 {timeout:g} 秒还没结束：可能有死循环、在等不会来的输入，"
                    "或者有没结束的线程、子进程",
                    expected=f"{timeout:g} 秒内结束",
                    actual=f"一直在运行，{tail}",
                )
            ) from None
        self._drain()
        return code

    def send_signal(self, sig: int) -> None:
        """给进程本身发信号，如 signal.SIGTERM、signal.SIGINT。

        Windows 上没有等价的信号：SIGINT 换成 CTRL_BREAK_EVENT
        （子进程直接退出，不会抛 KeyboardInterrupt），
        其他信号等于强制结束。依赖「收到信号后从容退出」的判题要在 Windows 上另外说明。
        """
        _spawn.graceful_signal(self._process, sig)

    def stop(self, grace: float = 5.0) -> int | None:
        """先发 SIGTERM 请它退出，等 grace 秒，再结束它和它启动的所有后代进程。返回退出码。"""
        code = _spawn.stop_tree(self._process, grace)
        self._finish()
        return code

    def kill(self) -> None:
        """立即结束它和它启动的所有后代进程。"""
        _spawn.kill_tree(self._process)
        self._finish()

    def _drain(self) -> None:
        # 进程退出后管道里可能还有没读完的输出；孙进程还占着管道时不一直等
        self._out.join(1.0)
        self._err.join(1.0)

    def _finish(self) -> None:
        self._drain()
        if not self._finished:
            self._finished = True
            for block in _logged.split(self.stderr)[0]:
                if crash := _crash(block):
                    _logged.add(crash.removeprefix("抛出了 "))
        _cleanup.unregister(self._handle)
        for pipe in (self._process.stdout, self._process.stderr, self._process.stdin):
            if pipe is not None:
                try:
                    pipe.close()
                except OSError:
                    pass

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()


def start_python(
    args: Sequence[str],
    *,
    cwd: str | Path | None = None,
    env: Mapping[str, str | None] | None = None,
    ready: str | re.Pattern[str] | None = None,
    ready_timeout: float = 10.0,
) -> PythonProcess:
    """用课程环境的 Python 起一个子进程：start_python(["-m", "consumer"], cwd=target_dir())。

    - args 是 python 后面的参数；env 里的变量覆盖当前环境，值为 None 表示去掉这个变量。
      总是带上 PYTHONUNBUFFERED=1、PYTHONUTF8=1（env 里写了以 env 为准）。
    - 给了 ready（正则表达式）时，等到输出里出现它才返回，见 PythonProcess.wait_for。
    - 标准输入是空的。判题结束、被 Ctrl+C 或被结束时，没停的子进程连同它的后代都会被结束。
    """
    __tracebackhide__ = True
    process = PythonProcess(args, cwd=cwd, env=env)
    if ready is not None:
        process.wait_for(ready, timeout=ready_timeout)
    return process


@dataclass(frozen=True, slots=True)
class PythonResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run_python(
    args: Sequence[str],
    *,
    timeout: float,
    cwd: str | Path | None = None,
    env: Mapping[str, str | None] | None = None,
    input: str | None = None,
) -> PythonResult:
    """运行一个 Python 子进程直到结束，返回退出码和输出；超过 timeout 秒时结束它，以三段式说明失败。

    input 是写给标准输入的文字（写完就关闭），不给时标准输入是空的。
    """
    __tracebackhide__ = True
    process = PythonProcess(args, cwd=cwd, env=env, input=input)
    try:
        code = process.wait(timeout)
    finally:
        process.kill()
    return PythonResult(process.args, code, process.stdout, process.stderr)
