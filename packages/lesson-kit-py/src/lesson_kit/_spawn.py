"""起子进程、结束整棵进程树：子进程工具、临时服务、模拟模型共用。

子进程自成一组（macOS / Linux 是新会话，Windows 是新进程组）：
- 结束时向整组发信号，它自己再起的子进程（进程池、服务的工作进程）一起结束；
- 终端的 Ctrl+C 不会直接打到它，由判题统一收尾。
"""

import os
import signal
import subprocess
import sys
import time
from collections.abc import Mapping, Sequence
from pathlib import Path


def popen(
    args: Sequence[str],
    *,
    cwd: str | Path | None,
    env: Mapping[str, str] | None,
    stdin: int,
) -> subprocess.Popen[bytes]:
    # 用 sys.platform 判断平台：mypy 认得这种写法，只检查当前平台的分支
    if sys.platform == "win32":
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
        return subprocess.Popen(
            list(args),
            cwd=cwd,
            env=dict(env) if env is not None else None,
            stdin=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=flags,
        )
    return subprocess.Popen(
        list(args),
        cwd=cwd,
        env=dict(env) if env is not None else None,
        stdin=stdin,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    )


def kill_tree(process: subprocess.Popen[bytes]) -> None:
    """立即结束进程和它所在的整组。进程已经退出时，组里剩下的后代进程也结束。"""
    if sys.platform == "win32":
        # /T 结束整棵进程树。进程已经退出时不再调用：进程号可能已经给了别的程序，
        # 它的后代也已经不在这棵树上，taskkill 找不到
        if process.poll() is not None:
            return
        subprocess.run(
            ["taskkill", "/pid", str(process.pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            # 组里已经没有进程；macOS 上组里只剩僵尸进程时报 PermissionError，同样当作已结束
            pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()


def graceful_signal(process: subprocess.Popen[bytes], sig: int) -> None:
    """发信号给进程本身（不是整组）。Windows 没有 SIGTERM、SIGINT 的等价物：

    SIGINT、SIGBREAK 换成 CTRL_BREAK_EVENT（子进程里的 Python 默认直接退出，
    不会抛 KeyboardInterrupt）；SIGTERM 和其他信号等于强制结束。
    """
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        if sig in (signal.SIGINT, getattr(signal, "SIGBREAK", -1)):
            os.kill(process.pid, signal.CTRL_BREAK_EVENT)
        else:
            process.kill()
        return
    try:
        os.kill(process.pid, sig)
    except ProcessLookupError:
        pass


def stop_tree(process: subprocess.Popen[bytes], grace: float) -> int | None:
    """先请进程自己退出（SIGTERM），等 grace 秒，再结束整组。返回退出码。"""
    if process.poll() is None:
        graceful_signal(process, signal.SIGTERM)
        deadline = time.monotonic() + grace
        while process.poll() is None and time.monotonic() < deadline:
            time.sleep(0.02)
    kill_tree(process)
    return process.returncode
