import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from textwrap import dedent

import pytest

from lesson_kit import run_python, start_python
from lesson_kit._cleanup import stop_all

posix_only = pytest.mark.skipif(
    sys.platform == "win32", reason="用进程号检查后代进程，只在 POSIX 上测"
)


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    # 已经退出、还没被回收的僵尸进程也算不在了
    state = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True)
    return not state.stdout.strip().startswith("Z") and state.stdout.strip() != ""


def wait_gone(pid: int, timeout: float = 5) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if not alive(pid):
            return True
        time.sleep(0.05)
    return False


# 起一个孙进程并打印它的进程号，然后一直运行
PARENT = dedent(
    """
    import subprocess, sys, time
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    print("child", child.pid, flush=True)
    print("ready", flush=True)
    time.sleep(60)
    """
)


def test_ready_output_and_stop_ends_whole_tree() -> None:
    process = start_python(["-c", PARENT], ready=r"ready")
    child = int(process.stdout.split()[1])
    assert alive(child)
    process.stop(grace=0.5)
    assert process.returncode is not None
    assert wait_gone(child)


def test_exit_before_ready_shows_crash(tmp_path: Path) -> None:
    script = tmp_path / "app.py"
    script.write_text("def main():\n    return 1 / 0\n\nmain()\n", encoding="utf-8")
    with pytest.raises(AssertionError) as caught:
        start_python([str(script)], ready="服务已就绪", ready_timeout=5)
    lines = str(caught.value).splitlines()
    assert lines[0] == f"python {script} 还没输出「服务已就绪」就退出了"
    assert lines[2].startswith("实际：退出码 1，抛出了 ZeroDivisionError: division by zero")


def test_ready_timeout_kills_process() -> None:
    started = time.monotonic()
    with pytest.raises(AssertionError) as caught:
        start_python(
            ["-c", "import time; print('working'); time.sleep(60)"],
            ready="ready",
            ready_timeout=0.5,
        )
    assert time.monotonic() - started < 3
    assert "运行了 0.5 秒还没输出「ready」" in str(caught.value)
    assert "最后的输出：working" in str(caught.value)


@posix_only
def test_send_signal_lets_child_clean_up() -> None:
    code = dedent(
        """
        import signal, sys, time
        def stop(signum, frame):
            print("stopping", flush=True)
            sys.exit(0)
        signal.signal(signal.SIGTERM, stop)
        print("ready", flush=True)
        time.sleep(60)
        """
    )
    process = start_python(["-c", code], ready="ready")
    process.send_signal(signal.SIGTERM)
    assert process.wait(5) == 0
    assert "stopping" in process.stdout


def test_run_python_with_input_and_env() -> None:
    result = run_python(
        ["-c", "import os, sys; print(sys.stdin.read().upper(), os.environ['GREETING'])"],
        timeout=10,
        input="hi",
        env={"GREETING": "你好"},
    )
    assert result.returncode == 0
    assert result.stdout.strip() == "HI 你好"


def test_run_python_timeout() -> None:
    with pytest.raises(AssertionError) as caught:
        run_python(["-c", "while True: pass"], timeout=0.5)
    assert "超过 0.5 秒还没结束" in str(caught.value)


def test_lots_of_output_does_not_block() -> None:
    result = run_python(["-c", "for i in range(200000): print('x' * 50, i)"], timeout=20)
    assert result.returncode == 0
    assert result.stdout.rstrip().endswith("199999")
    assert len(result.stdout) <= 1_000_000


@posix_only
def test_stop_all_cleans_up_forgotten_process() -> None:
    process = start_python(["-c", PARENT], ready="ready")
    child = int(process.stdout.split()[1])
    stop_all(quick=True)
    assert wait_gone(process.pid) and wait_gone(child)


@posix_only
def test_terminated_judge_leaves_no_process(pytester: pytest.Pytester) -> None:
    """判题进程被 SIGTERM 结束（课程命令超时、Ctrl+C）时，它起的子进程连同后代都被结束。"""
    pytester.makefile(".toml", pyproject="[tool.pytest.ini_options]\n")
    pytester.makepyfile(
        test_hang=f"""
        from lesson_kit import start_python

        def test_hang():
            process = start_python(["-c", {PARENT!r}], ready="ready")
            print("pids", process.pid, process.stdout.split()[1], flush=True)
            import time
            time.sleep(60)
        """
    )
    judge = subprocess.Popen(
        [sys.executable, "-m", "pytest", "-c", "pyproject.toml", "-s", "-p", "no:cacheprovider"],
        cwd=pytester.path,
        stdout=subprocess.PIPE,
        text=True,
    )
    assert judge.stdout is not None
    pids: list[int] = []
    for line in judge.stdout:
        if "pids" in line:
            pids = [int(part) for part in line.split()[-2:]]
            break
    judge.send_signal(signal.SIGTERM)
    judge.wait(10)
    assert pids and all(wait_gone(pid) for pid in pids)
