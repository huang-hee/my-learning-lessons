import asyncio
import sys
from pathlib import Path

from httpx import ASGITransport, AsyncClient

# 示例和判题可以指向参考答案，也可以指向学习者目录。
sys.path.insert(0, str(Path.cwd()))
sys.path.insert(1, str(Path(__file__).resolve().parent.parent))

from list_stats import StatsService  # noqa: E402
from policy_cache import PolicyCache  # noqa: E402
from stats_source import make_source  # noqa: E402

from dev.app import create_app  # noqa: E402


async def main() -> None:
    source = make_source(50)
    app = create_app(
        StatsService(source, PolicyCache(source)), {"alice-demo": "alice", "bob-demo": "bob"}
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://lesson") as client:
        alice = {"Authorization": "Bearer alice-demo"}
        bob = {"Authorization": "Bearer bob-demo"}

        print("第 1 幕：同一用户重复请求，每页 50 条")
        for _ in range(3):
            response = await client.get("/api/sessions", params={"limit": 50}, headers=alice)
            response.raise_for_status()
        print(
            f"消息查询 {source.calls['message_queries']} 次；"
            f"读取规则 {source.calls['load_policy']} 次"
        )

        print("\n第 2 幕：同样是 1 条消息，两个用户的精选规则不同")
        for headers in (alice, bob):
            response = await client.get("/api/sessions", params={"limit": 50}, headers=headers)
            row = next(row for row in response.json()["sessions"] if row["message_count"] == 1)
            print(f"{row['id']}: featured={row['featured']}")

        print("\n第 3 幕：两个请求同时遇到同一个冷键")
        cold = make_source(50)
        cold_app = create_app(StatsService(cold, PolicyCache(cold)), {"alice-demo": "alice"})
        async with AsyncClient(
            transport=ASGITransport(app=cold_app), base_url="http://lesson"
        ) as cold_client:
            responses = await asyncio.gather(
                cold_client.get("/api/sessions", headers=alice),
                cold_client.get("/api/sessions", headers=alice),
            )
        print(
            f"状态码 {[response.status_code for response in responses]}；"
            f"读取规则 {cold.calls['load_policy']} 次"
        )


if __name__ == "__main__":
    asyncio.run(main())
