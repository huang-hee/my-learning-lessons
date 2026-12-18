import asyncio
import sys
from pathlib import Path

from httpx import ASGITransport, AsyncClient

# CLI 的 cwd 是选中的起始代码、练习或参考答案。
sys.path.insert(0, str(Path.cwd()))
from app import create_app  # noqa: E402


async def main() -> None:
    app = create_app(api_keys={"demo": "demo-owner", "other": "other-owner"})
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://lesson",
        ) as client,
    ):
        demo = {"Authorization": "Bearer demo"}
        other = {"Authorization": "Bearer other"}
        print("第 1 幕：公开健康检查，受保护接口先鉴权")
        health = await client.get("/healthz")
        no_key = await client.post(
            "/api/sessions", content="{", headers={"Content-Type": "application/json"}
        )
        print(f"健康检查 {health.status_code}，缺密钥的坏 JSON {no_key.status_code}")

        print("第 2 幕：创建会话，对外只列出公开字段")
        created = await client.post("/api/sessions", json={"title": " 第一份资料 "}, headers=demo)
        print(f"创建 {created.status_code}")
        if created.status_code == 201:
            session = created.json()["session"]
            print(f"标题 {session['title']}，字段 {'、'.join(sorted(session))}")
            own = await client.get(f"/api/sessions/{session['id']}", headers=demo)
            foreign = await client.get(f"/api/sessions/{session['id']}", headers=other)
            print(f"自己查询 {own.status_code}，别人查询 {foreign.status_code}")

        print("第 3 幕：统一错误和请求编号")
        bad = await client.get(
            "/api/sessions?limit=0", headers={**demo, "x-request-id": "demo-request"}
        )
        missing = await client.delete("/api/sessions", headers=demo)
        print(f"参数错误 {bad.status_code}，请求编号 {bad.headers.get('x-request-id', '缺失')}")
        print(f"方法未注册 {missing.status_code}")


if __name__ == "__main__":
    asyncio.run(main())
