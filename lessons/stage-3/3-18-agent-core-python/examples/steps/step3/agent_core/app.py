from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass

import httpx

from agent_core.config import Config
from agent_core.db.transaction import Database
from agent_core.events.event_bus import EventBus
from agent_core.events.run_events import RunEvents
from agent_core.hash import sha256
from agent_core.llm.chat_client import ChatClient
from agent_core.runner.active_runs import ActiveRuns
from agent_core.runner.deps import ExecutorDeps
from agent_core.runner.executor import Executor


@dataclass(frozen=True, slots=True)
class Core:
    """应用的全部依赖，在启动时组装一次，交给 HTTP 层和执行器。"""

    config: Config
    db: Database
    bus: EventBus
    events: RunEvents
    active_runs: ActiveRuns
    executor: Executor
    api_key_hashes: frozenset[str]
    """API Key 的 SHA-256；只在内存里保留哈希，鉴权时比较哈希。"""
    cors_origins: frozenset[str]


# region 组装
@asynccontextmanager
async def open_core(
    config: Config, db: Database, transport: httpx.AsyncBaseTransport | None = None
) -> AsyncIterator[Core]:
    """组装依赖。

    退出 async with 时按创建的倒序收尾：先停下所有任务，再关闭它们用到的 HTTP 连接池。
    transport 只在测试里传入，用来换掉真实的网络请求。
    """
    # timeout=None：总时长由执行器的 asyncio.timeout 控制（见 llm/chat_client.py）。
    # trust_env=False：不读取 HTTP_PROXY、ALL_PROXY 等环境变量。httpx 默认会读，
    # 请求本机的模拟模型也会被转给代理（ALL_PROXY 是 socks 代理时还会因为缺少依赖直接报错）；
    # Node 版用的 fetch 默认也不读这些变量
    async with httpx.AsyncClient(timeout=None, trust_env=False, transport=transport) as http:
        bus = EventBus()
        events = RunEvents(db, bus)
        active_runs = ActiveRuns()
        chat = ChatClient(http, config.llm)
        executor = Executor(ExecutorDeps(config, db, events, active_runs, chat))
        try:
            yield Core(
                config=config,
                db=db,
                bus=bus,
                events=events,
                active_runs=active_runs,
                executor=executor,
                api_key_hashes=frozenset(sha256(key) for key in config.api_keys),
                cors_origins=frozenset(config.cors_origins),
            )
        finally:
            bus.close()
            await active_runs.cancel_all()


# endregion 组装
