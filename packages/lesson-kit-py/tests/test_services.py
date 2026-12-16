"""真的起 PostgreSQL、Redis 和模拟模型。

来源按 Node 版的规则自己找：线上是本机的 PostgreSQL 和 Docker 的 Redis。
"""

import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlparse

import pytest

from lesson_kit import ServiceUnavailableError, start_mock_llm, start_postgres, start_redis


def gone(pid: int, timeout: float = 10) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        except PermissionError:
            return False
        time.sleep(0.05)
    return False


def redis_command(url: str, *parts: str) -> bytes:
    """不装 Redis 客户端，直接按协议发一条命令。"""
    parsed = urlparse(url)
    with socket.create_connection((parsed.hostname or "127.0.0.1", parsed.port or 6379), 5) as conn:
        commands = []
        if parsed.password:
            commands.append(["AUTH", parsed.password])
        database = parsed.path.strip("/")
        if database:
            commands.append(["SELECT", database])
        commands.append(list(parts))
        for command in commands:
            payload = f"*{len(command)}\r\n" + "".join(
                f"${len(p.encode())}\r\n{p}\r\n" for p in command
            )
            conn.sendall(payload.encode())
            reply = conn.recv(4096)
        return reply


def test_postgres_databases() -> None:
    with start_postgres() as pg:
        assert pg.url.startswith("postgres")
        assert pg.source in ("env", "local", "docker")
        with pg.create_database() as db:
            assert db.name.startswith("mll_test_") and db.name in db.url
        with pytest.raises(RuntimeError):
            # 删过的库不能再删
            db.drop()
        pid = pg.pid
    assert gone(pid)


def test_redis_flush() -> None:
    with start_redis() as redis:
        assert redis_command(redis.url, "SET", "k", "v") == b"+OK\r\n"
        redis.flush()
        assert redis_command(redis.url, "DBSIZE") == b":0\r\n"
        pid = redis.pid
    assert gone(pid)


def test_unavailable_source_explained(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TEST_DATABASE_URL", raising=False)
    with pytest.raises(ServiceUnavailableError) as caught:
        start_postgres(sources=["env"])
    lines = str(caught.value).splitlines()
    assert lines == [
        "判题要用临时的 PostgreSQL，但没能启动，这不是你的代码的问题。"
        "运行 pnpm lesson doctor 查看原因和解决办法",
        "期望：能启动 PostgreSQL",
        "实际：环境变量 TEST_DATABASE_URL：没有设置",
    ]
    assert "任选一种办法解决" in caught.value.reason


def test_mock_llm() -> None:
    with start_mock_llm() as llm:
        assert llm.base_url == f"{llm.url}/v1"
        request = urllib.request.Request(
            f"{llm.base_url}/chat/completions",
            data=json.dumps(
                {"model": "mock", "messages": [{"role": "user", "content": "你好"}]}
            ).encode(),
            headers={"content-type": "application/json"},
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=10) as response:
            body = json.load(response)
        assert body["choices"][0]["message"]["content"]
        pid = llm.pid
    assert gone(pid)


@pytest.mark.skipif(os.name != "posix", reason="用 SIGKILL 模拟判题进程被强制结束")
def test_killed_judge_leaves_no_service(pytester: pytest.Pytester) -> None:
    """判题进程被强制结束、来不及收尾时，看护进程发现标准输入关闭，自己停掉服务。"""
    pytester.makefile(".toml", pyproject="[tool.pytest.ini_options]\n")
    pytester.makepyfile(
        test_hang="""
        import time
        from lesson_kit import start_mock_llm, start_postgres

        def test_hang():
            pg = start_postgres()
            llm = start_mock_llm()
            print("pids", pg.pid, llm.pid, flush=True)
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
    judge.kill()
    judge.wait(10)
    assert pids and all(gone(pid, 30) for pid in pids)
