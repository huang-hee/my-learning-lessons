"""在进程内启动整个服务（真实的 uvicorn 和端口，模型换成 MockTransport），检查取消、断开和退出。"""

import asyncio
import json
import signal
import socket
from collections.abc import AsyncIterator, Callable
from contextlib import aclosing, asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx
import pytest
import uvicorn
from starlette.requests import ClientDisconnect, Request
from starlette.types import Message, Scope

from agent_core.app import Core, open_core
from agent_core.config import load_config
from agent_core.db.database import open_database
from agent_core.events import event_bus
from agent_core.hash import sha256
from agent_core.main import AgentServer
from agent_core.routes.events import event_stream, stream_events
from agent_core.store.outcomes import Completed
from agent_core.web.server import create_http_app


@dataclass
class Model:
    """假模型：记录有多少个流还开着。"""

    open_streams: int = 0

    async def body(self, chunks: list[dict[str, object]], forever: bool) -> AsyncIterator[bytes]:
        self.open_streams += 1
        try:
            for chunk in chunks:
                yield f"data: {json.dumps(chunk)}\n\n".encode()
            while forever:
                yield b'data: {"choices":[{"delta":{"content":"."}}]}\n\n'
                await asyncio.sleep(0.02)
            yield b"data: [DONE]\n\n"
        finally:
            self.open_streams -= 1

    def handle(self, request: httpx.Request) -> httpx.Response:
        text = json.dumps(json.loads(request.content)["messages"], ensure_ascii=False)
        if '"tool"' in text:
            return httpx.Response(200, content=self.body([delta(content="完成")], False))
        if "[slow-tool]" in text:
            call = {
                "index": 0,
                "id": "c",
                "function": {"name": "slow_task", "arguments": '{"seconds": 30}'},
            }
            return httpx.Response(200, content=self.body([delta(tool_calls=[call])], False))
        return httpx.Response(200, content=self.body([], forever=True))


def delta(**fields: object) -> dict[str, object]:
    return {"choices": [{"index": 0, "delta": fields}]}


@asynccontextmanager
async def running(
    tmp_path: Path, model: Model
) -> AsyncIterator[tuple[httpx.AsyncClient, Core, AgentServer]]:
    config = load_config({"API_KEYS": "k", "DB_PATH": str(tmp_path / "a.db"), "HEARTBEAT_MS": "50"})
    db = open_database(config.db_path)
    sock = socket.create_server(("127.0.0.1", 0))
    async with open_core(config, db, httpx.MockTransport(model.handle)) as core:
        uv_config = uvicorn.Config(create_http_app(core), lifespan="off", log_level="warning")
        server = AgentServer(uv_config, on_shutdown=core.bus.close)
        serving = asyncio.create_task(server.serve(sockets=[sock]))
        while not server.started:  # noqa: ASYNC110 等的是别人的属性，没有事件可等
            await asyncio.sleep(0.01)
        base = f"http://127.0.0.1:{sock.getsockname()[1]}"
        headers = {"Authorization": "Bearer k"}
        async with httpx.AsyncClient(base_url=base, headers=headers, trust_env=False) as http:
            yield http, core, server
        server.should_exit = True
        await serving
    db.close()


async def until(condition: Callable[[], bool], seconds: float = 2) -> None:
    async with asyncio.timeout(seconds):
        while not condition():  # noqa: ASYNC110 轮询别处的状态
            await asyncio.sleep(0.01)


async def test_disconnect_removes_subscription(tmp_path: Path) -> None:
    model = Model()
    async with running(tmp_path, model) as (http, core, _):
        run_id = (await http.post("/v1/runs", json={"input": "慢"})).json()["run"]["id"]
        async with http.stream("GET", f"/v1/runs/{run_id}/events") as response:
            lines = response.aiter_lines()
            assert await anext(lines) == "retry: 1000"
            await until(lambda: core.bus.subscriber_count(run_id) == 1)
        await until(lambda: core.bus.subscriber_count(run_id) == 0)
        # 断开不影响任务：模型的流还在读
        assert model.open_streams == 1


async def test_cancel_reaches_model_request_and_tool(tmp_path: Path) -> None:
    model = Model()
    async with running(tmp_path, model) as (http, core, _):
        run_id = (await http.post("/v1/runs", json={"input": "慢"})).json()["run"]["id"]
        await until(lambda: model.open_streams == 1)
        await http.post(f"/v1/runs/{run_id}/cancel")
        await until(lambda: model.open_streams == 0)

        # 工具执行期间连接空闲，按 HEARTBEAT_MS 收到心跳；取消后工具和任务都立即停下
        run_id = (await http.post("/v1/runs", json={"input": "[slow-tool]"})).json()["run"]["id"]
        async with http.stream("GET", f"/v1/runs/{run_id}/events") as response:
            async with asyncio.timeout(2):
                async for line in response.aiter_lines():
                    if line == ": ping":
                        break
        await http.post(f"/v1/runs/{run_id}/cancel")
        await until(lambda: not core.active_runs.running_ids())


async def test_shutdown_closes_event_streams_first(tmp_path: Path) -> None:
    model = Model()
    async with running(tmp_path, model) as (http, _, server):
        run_id = (await http.post("/v1/runs", json={"input": "慢"})).json()["run"]["id"]
        async with http.stream("GET", f"/v1/runs/{run_id}/events") as response:
            lines = response.aiter_lines()
            await anext(lines)
            server.handle_exit(signal.SIGTERM, None)
            server.handle_exit(signal.SIGTERM, None)
            async with asyncio.timeout(2):
                rest = [line async for line in lines]
        # 事件流在任务结束之前就被关掉了：没有终态事件，任务留给下次启动时处理
        terminal = ("event: run.completed", "event: run.failed", "event: run.cancelled")
        assert not any(line.startswith(terminal) for line in rest)
        assert server.should_exit and not server.force_exit


async def test_large_unread_request_body_keeps_not_found(tmp_path: Path) -> None:
    async with running(tmp_path, Model()) as (http, _, _):
        created = await http.post("/v1/runs", json={"input": "你好"})
        run_id = created.json()["run"]["id"]
        for path in (
            "/v1/route_missing",
            "/v1/runs/run_missing/approvals/call_missing",
            f"/v1/runs/{run_id}/approvals/call_missing",
        ):
            response = await http.post(path, content=b" " * (1024 * 1024 + 1))
            assert response.status_code == 404
            assert response.json()["error"]["code"] == "not_found"


async def test_request_body_limit_with_padded_content_length(tmp_path: Path) -> None:
    async with running(tmp_path, Model()) as (http, _, _):
        content = b'{"input":"hello"}'.ljust(1024 * 1024, b" ")
        response = await http.post(
            "/v1/runs",
            content=content,
            headers={"Content-Type": "application/json", "Content-Length": f"0{len(content)}"},
        )
        assert response.status_code == 201

        response = await http.post(
            "/v1/runs",
            content=content + b" ",
            headers={"Content-Type": "application/json", "Content-Length": str(len(content) + 1)},
        )
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_request"
        assert response.json()["error"]["details"]["fields"] == ["body"]


@pytest.mark.parametrize("spec_version", ["2.3", "2.4"])
async def test_disconnect_during_event_send_releases_subscription(
    tmp_path: Path, spec_version: str
) -> None:
    model = Model()
    async with running(tmp_path, model) as (http, core, _):
        run_id = (await http.post("/v1/runs", json={"input": "慢"})).json()["run"]["id"]
        scope: Scope = {
            "type": "http",
            "asgi": {"spec_version": spec_version},
            "headers": [],
            "query_string": b"",
        }
        response = await stream_events(run_id, Request(scope), core, sha256("k"))
        sending_event = asyncio.Event()

        async def receive() -> Message:
            await sending_event.wait()
            return {"type": "http.disconnect"}

        async def send(message: Message) -> None:
            if not message.get("body", b"").startswith(b"id:"):
                return
            assert core.bus.subscriber_count(run_id) == 1
            sending_event.set()
            if spec_version == "2.4":
                raise OSError("connection closed")
            await asyncio.Event().wait()

        async with asyncio.timeout(2):
            if spec_version == "2.4":
                with pytest.raises(ClientDisconnect):
                    await response(scope, receive, send)
            else:
                await response(scope, receive, send)
        assert sending_event.is_set()
        assert core.bus.subscriber_count(run_id) == 0
        assert run_id in core.active_runs.running_ids()


async def test_stream_recovers_overflow_without_ending_response(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(event_bus, "SUBSCRIPTION_LIMIT", 2)
    async with running(tmp_path, Model()) as (http, core, _):
        monkeypatch.setattr(core.executor, "start", lambda _run_id: None)
        run_id = (await http.post("/v1/runs", json={"input": "慢"})).json()["run"]["id"]
        assert core.events.mark_started(run_id)
        async with aclosing(event_stream(core, run_id, 0)) as stream:
            assert await anext(stream) == "retry: 1000\n\n"
            assert (await anext(stream)).startswith("id: 1\n")

            # 第一次积压发生在历史补发期间，第二次发生在实时转发期间。
            for first_seq in (2, 5):
                for _ in range(3):
                    assert core.events.append(
                        run_id, "message.delta", {"message_id": "msg_test", "delta": "字"}
                    )
                for seq in range(first_seq, first_seq + 3):
                    assert (await anext(stream)).startswith(f"id: {seq}\n")
                assert await anext(stream) == ": ping\n\n"
                assert core.bus.subscriber_count(run_id) == 1

            assert core.events.finish(run_id, Completed(output="完成"))
            assert (await anext(stream)).startswith("id: 8\nevent: run.completed\n")
            assert await anext(stream, None) is None
        assert core.bus.subscriber_count(run_id) == 0
