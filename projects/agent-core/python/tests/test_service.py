"""在进程内启动整个服务（真实的 uvicorn 和端口，模型换成 MockTransport），检查取消、断开和退出。

事件流的补发、断开和积压在 test_event_stream.py。
"""

import asyncio
import json
import signal
import socket
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

import httpx
import uvicorn

from agent_core.app import Core, open_core
from agent_core.config import load_config
from agent_core.db.database import open_database
from agent_core.main import AgentServer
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
            return streamed(self.body([delta(content="完成")], False))
        if "[slow-tool]" in text:
            call = {
                "index": 0,
                "id": "c",
                "function": {"name": "slow_task", "arguments": '{"seconds": 30}'},
            }
            return streamed(self.body([delta(tool_calls=[call])], False))
        return streamed(self.body([], forever=True))


def streamed(content: AsyncIterator[bytes]) -> httpx.Response:
    return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=content)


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
