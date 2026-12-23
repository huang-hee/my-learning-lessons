"""判题前先看一眼服务：发起的任务会不会开始执行。

在被测目录里运行，PYTHONPATH 指向它。结果是标准输出的最后一行 JSON：

- {"run": "started"}：任务离开了 queued
- {"run": "no_model"}：任务没有请求模型就完成了
- {"run": "queued"} 或 {"run": "not_created", "reason": …}：任务还不会执行

代码加载时抛异常、运行中途退出时没有结果，由契约测试说明原因。
一直没有结果时（有同步代码停不下来），把当时停在哪一行写到标准错误，然后退出。
"""

import asyncio
import faulthandler
import json
import tempfile
from pathlib import Path

# 规格允许任务创建后排队 5 秒，和契约测试的时限一致
QUEUED_SECONDS = 5
STUCK_SECONDS = 20


async def probe(directory: str) -> dict[str, str]:
    import httpx

    from agent_core.app import open_core
    from agent_core.config import load_config
    from agent_core.db.database import open_database
    from agent_core.web.server import create_http_app

    requests = 0

    def reply(request: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        content = b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, content=content)

    config = load_config({"API_KEYS": "k", "DB_PATH": str(Path(directory) / "probe.db")})
    db = open_database(config.db_path)
    async with open_core(config, db, httpx.MockTransport(reply)) as core:
        transport = httpx.ASGITransport(create_http_app(core), raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://probe") as http:
            response = await http.post(
                "/v1/runs", json={"input": "你好"}, headers={"Authorization": "Bearer k"}
            )
        if response.status_code != 201:
            return {"run": "not_created", "reason": f"HTTP {response.status_code} {response.text}"}
        # 只认数据库里的状态：查询接口可能还没写完
        for _ in range(QUEUED_SECONDS * 50):
            row = db.execute("SELECT status FROM runs").fetchone()
            if row is not None and row[0] == "completed" and requests == 0:
                return {"run": "no_model"}
            if row is not None and (row[0] != "queued" or requests > 0):
                return {"run": "started"}
            await asyncio.sleep(0.02)
    return {"run": "queued"}


def main() -> None:
    faulthandler.dump_traceback_later(STUCK_SECONDS, exit=True)
    with tempfile.TemporaryDirectory(prefix="mll-probe-") as directory:
        result = asyncio.run(probe(directory))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
