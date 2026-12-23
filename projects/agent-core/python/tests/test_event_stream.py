"""事件流里从 HTTP 看不出来的行为：补发转成实时的那一刻、断开之后的订阅、补发途中退出、积压溢出。

不启动端口，直接调用 ASGI 应用。每条测试自己决定「数据什么时候算发出去了」，
把连接停在要检查的位置，不靠等待时间碰运气。
"""

import asyncio
import re
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pytest
from starlette.requests import ClientDisconnect
from starlette.types import ASGIApp, Message, Scope

from agent_core.app import Core, open_core
from agent_core.config import load_config
from agent_core.db.database import open_database
from agent_core.events import event_bus
from agent_core.routes import events as routes
from agent_core.store.events import RunEvent
from agent_core.store.outcomes import Completed
from agent_core.web.server import create_http_app

TIMEOUT_SECONDS = 10
"""只用来结束卡住的连接。正常时几十毫秒就跑完，判断对错不看用了多久。"""

type OnText = Callable[[str], None]


@asynccontextmanager
async def started_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[tuple[ASGIApp, Core, str]]:
    """一个已经开始、但没有执行器在跑的任务：事件全部由测试写入。"""
    env = {"API_KEYS": "k", "DB_PATH": str(tmp_path / "events.db"), "HEARTBEAT_MS": "20"}
    config = load_config(env)
    db = open_database(config.db_path)
    async with open_core(config, db) as core:
        monkeypatch.setattr(core.executor, "start", lambda _run_id: None)
        app = create_http_app(core)
        transport = httpx.ASGITransport(app)
        headers = {"Authorization": "Bearer k"}
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test", headers=headers
        ) as http:
            response = await http.post("/v1/runs", json={"input": "你好"})
        assert response.status_code == 201, response.text
        run_id: str = response.json()["run"]["id"]
        assert core.events.mark_started(run_id)
        yield app, core, run_id
    db.close()


class Connection:
    """一条事件流连接。on_text 在每段数据发出时调用；hold() 之后，下一段数据一直发不完。"""

    def __init__(self, app: ASGIApp, run_id: str, on_text: OnText, spec_version: str = "2.3"):
        self._app = app
        self._path = f"/v1/runs/{run_id}/events"
        self._on_text = on_text
        self._spec_version = spec_version
        self.held = False
        self._disconnected = asyncio.Event()
        self._request_sent = False

    def hold(self) -> None:
        self.held = True

    def disconnect(self) -> None:
        self._disconnected.set()

    async def run(self) -> None:
        """处理这次请求，直到服务结束响应，或者发现连接已经断开。"""
        scope: Scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": self._spec_version},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": self._path,
            "raw_path": self._path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [(b"host", b"test"), (b"authorization", b"Bearer k")],
            "client": ("127.0.0.1", 1),
            "server": ("127.0.0.1", 80),
        }
        async with asyncio.timeout(TIMEOUT_SECONDS):
            await self._app(scope, self._receive, self._send)

    async def _receive(self) -> Message:
        if not self._request_sent:
            self._request_sent = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await self._disconnected.wait()
        return {"type": "http.disconnect"}

    async def _send(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            assert message["status"] == 200, f"事件流返回了 {message['status']}"
            return
        if text := message.get("body", b"").decode():
            self._on_text(text)
        if self.held:
            await self._disconnected.wait()
            # ASGI 2.4 起，往断开的连接发送会报错；更早的版本只能从 receive 得知
            if self._spec_version == "2.4":
                raise OSError("连接已断开")
        # 真实的发送会让出事件循环，其他任务可以在这时写入新事件
        await asyncio.sleep(0)


def append(core: Core, run_id: str) -> int:
    event = core.events.append(run_id, "message.delta", {"message_id": "msg_test", "delta": "字"})
    assert event is not None, "任务还没结束，append 应当写入事件并返回它"
    return event.seq


def ids_of(text: str) -> list[int]:
    return [int(seq) for seq in re.findall(r"^id: ?(\d+)$", text, re.MULTILINE)]


async def test_events_written_while_switching_to_live_are_delivered(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """补发转成实时的那一刻写入的事件不丢、不重"""
    async with started_run(tmp_path, monkeypatch) as (app, core, run_id):
        history = [1, append(core, run_id), append(core, run_id)]
        received: list[int] = []
        written = history[-1]
        moments = {"最后一条历史刚发出时": 0, "刚查到没有更多历史时": 0}
        lost: list[str] = []
        before_live: list[int] = []
        finished = False

        def write(moment: str) -> None:
            nonlocal written
            written = moments[moment] = append(core, run_id)

        def on_text(text: str) -> None:
            nonlocal finished
            received.extend(ids_of(text))
            if received and received[-1] == history[-1] and not moments["最后一条历史刚发出时"]:
                write("最后一条历史刚发出时")
            # 收到心跳说明连接已经在等实时事件，这之前写入的都该送到了。写入终态让它结束
            if text.startswith(":") and not finished:
                before_live.extend(received)
                lost.extend(
                    f"第 {seq} 条是{moment}写入的"
                    for moment, seq in moments.items()
                    if seq > 0 and seq not in received
                )
                finished = core.events.finish(run_id, Completed(output="完成"))

        def on_sql(sql: str) -> None:
            # 所有已写入的事件都发出去了还在查，这次查询的结果一定为空。排到事件循环的下一轮再写：
            # 从查询返回到订阅之间只要有一次让出，新事件就会落在这个空当里
            if (
                re.match(r"\s*SELECT\b.*\bFROM\s+events\b", sql, re.IGNORECASE | re.DOTALL)
                and received
                and received[-1] == written
                and not moments["刚查到没有更多历史时"]
            ):
                moments["刚查到没有更多历史时"] = -1
                asyncio.get_running_loop().call_soon(write, "刚查到没有更多历史时")

        core.db.set_trace_callback(on_sql)
        try:
            await Connection(app, run_id, on_text).run()
        except TimeoutError:
            pass  # 没有等到终态，由下面的比较说明少了哪几条
        finally:
            core.db.set_trace_callback(None)

        last = written + 1
        assert not lost, (
            f"补发和实时之间漏了事件：{'，'.join(lost)}，连接转去等实时事件时还没有送到"
            f"\n期望：等实时事件之前，已写入的都送到客户端\n实际：那时只收到 {before_live}"
        )
        assert received == list(range(1, last + 1)), (
            "补发和实时之间漏了事件或者发重了"
            f"\n期望：序号从 1 到 {last}，各收到一次\n实际：{received}"
        )


async def test_disconnect_releases_subscription(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """客户端断开后，这条连接的订阅随之释放"""
    for moment, spec_version in [
        ("等待下一条事件时", "2.3"),
        ("发送事件的途中", "2.3"),
        ("发送事件的途中", "2.4"),
    ]:
        directory = tmp_path / f"{moment}-{spec_version}"
        directory.mkdir()
        await check_disconnect(directory, monkeypatch, moment, spec_version)


async def check_disconnect(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, moment: str, spec_version: str
) -> None:
    async with started_run(tmp_path, monkeypatch) as (app, core, run_id):
        live = False

        def on_text(text: str) -> None:
            nonlocal live
            if text.startswith(":") and not live:
                live = True
                count = core.bus.subscriber_count(run_id)
                assert count == 1, (
                    "事件流已经在等实时事件，总线上却没有登记这条连接"
                    f"\n期望：subscriber_count 是 1\n实际：{count}"
                )
                if moment == "等待下一条事件时":
                    connection.disconnect()
                else:
                    append(core, run_id)
            elif live and ids_of(text):
                connection.hold()
                connection.disconnect()

        connection = Connection(app, run_id, on_text, spec_version)
        try:
            await connection.run()
        except ClientDisconnect:
            pass  # ASGI 2.4：响应把断开报告给服务器，这是正常的结束方式
        except TimeoutError:
            if live and not connection.held and moment != "等待下一条事件时":
                raise AssertionError(
                    f"连接在等实时事件时写入了一条，{TIMEOUT_SECONDS} 秒后还没有发出"
                    "\n期望：事件一写入就发给客户端\n实际：只有心跳，没有这条事件"
                ) from None
            raise AssertionError(
                f"在{moment}断开，{TIMEOUT_SECONDS} 秒后请求还没有结束"
                "\n期望：发现断开后结束这次响应\n实际：处理函数还在等待"
            ) from None
        count = core.bus.subscriber_count(run_id)
        assert count == 0, (
            f"在{moment}断开，订阅还留在总线上，每刷新一次页面就多一个"
            f"\n期望：subscriber_count 是 0\n实际：{count}"
        )


async def test_shutdown_during_replay_leaves_no_gap(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """补发途中服务退出，发出的序号仍连续，重连后补齐"""
    async with started_run(tmp_path, monkeypatch) as (app, core, run_id):
        last = 1
        while last < 250:
            last = append(core, run_id)
        received: list[int] = []
        closed = False

        def on_text(text: str) -> None:
            nonlocal last, closed
            received.extend(ids_of(text))
            if len(received) >= 10 and not closed:
                closed = True
                last = append(core, run_id)  # 任务还在写，这一条只在订阅的队列里
                core.bus.close()  # 收到 SIGTERM 时，AgentServer 调用的就是它

        await run_until_closed(Connection(app, run_id, on_text), "服务退出时")
        check_no_gap(received, "补发途中服务退出，发给客户端的序号断了")

        # 用同一个数据文件重新启动，客户端带着最后收到的序号重连
        monkeypatch.setattr(routes, "resolve_cursor", lambda *_: received[-1])
        async with open_core(core.config, core.db) as restarted:

            def on_text_again(text: str) -> None:
                nonlocal last
                received.extend(ids_of(text))
                if text.startswith(":") and restarted.events.finish(run_id, Completed(output="")):
                    last += 1

            again = Connection(create_http_app(restarted), run_id, on_text_again)
            await run_until_closed(again, "重连后任务结束时")
        assert received == list(range(1, last + 1)), (
            "服务退出后重新启动，客户端用最后收到的序号重连，两次加起来不等于全部事件"
            f"\n期望：序号从 1 到 {last}，各收到一次"
            f"\n实际：收到 {len(received)} 条，{differences(received, last)}"
        )


async def run_until_closed(connection: Connection, moment: str) -> None:
    try:
        await connection.run()
    except TimeoutError:
        raise AssertionError(
            f"{moment}，{TIMEOUT_SECONDS} 秒后事件流还没有结束"
            "\n期望：服务端结束这次响应\n实际：处理函数还在等待"
        ) from None


def check_no_gap(received: list[int], problem: str) -> None:
    for previous, seq in zip([0, *received], received, strict=False):
        assert seq == previous + 1, (
            f"{problem}：{previous} 之后是 {seq}。重连时只报最后收到的序号，跳过的再也要不回来"
            "\n期望：序号从 1 开始一个接一个，没补发完的可以不发，留给重连"
            f"\n实际：{previous}, {seq}"
        )


def differences(received: list[int], last: int) -> str:
    """说明收到的序号比 1 到 last 少了哪些、哪些收到不止一次，太多时只列前几个"""
    missing = sorted(set(range(1, last + 1)) - set(received))
    repeated = sorted({seq for seq in received if received.count(seq) > 1})
    parts = [
        f"{label} {len(seqs)} 条（{'、'.join(map(str, seqs[:5]))}{'……' if len(seqs) > 5 else ''}）"
        for label, seqs in (("缺", missing), ("重复", repeated))
        if seqs
    ]
    return "，".join(parts) or "一条不缺，但顺序不对"


async def test_missed_notification_is_filled_from_the_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """总线漏了一次通知，下一条到来时先从数据库补上中间的"""
    async with started_run(tmp_path, monkeypatch) as (app, core, run_id):
        received: list[int] = []
        publish = core.bus.publish

        def drop_second(event: RunEvent) -> None:
            if event.seq != 2:
                publish(event)

        monkeypatch.setattr(core.bus, "publish", drop_second)

        def on_text(text: str) -> None:
            received.extend(ids_of(text))
            if text.startswith(":") and received == [1]:
                append(core, run_id)
                append(core, run_id)
            elif text.startswith(":") and received == [1, 2, 3]:
                core.events.finish(run_id, Completed(output="完成"))

        await run_until_closed(Connection(app, run_id, on_text), "任务结束时")
        assert received == [1, 2, 3, 4]


async def test_overflow_is_replayed_on_the_same_connection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """积压溢出后，在同一条连接上从数据库补齐"""
    monkeypatch.setattr(event_bus, "SUBSCRIPTION_LIMIT", 2)
    async with started_run(tmp_path, monkeypatch) as (app, core, run_id):
        received: list[int] = []
        bursts = 0

        def on_text(text: str) -> None:
            nonlocal bursts
            received.extend(ids_of(text))
            # 第一次积压在补发途中，第二次在等待实时事件时
            if bursts == 0 or (bursts == 1 and text.startswith(":")):
                bursts += 1
                for _ in range(5):
                    append(core, run_id)
            elif bursts == 2 and text.startswith(":"):
                bursts += 1
                assert core.events.finish(run_id, Completed(output="完成"))

        await Connection(app, run_id, on_text).run()
        assert received == list(range(1, 13))
        assert core.bus.subscriber_count(run_id) == 0
