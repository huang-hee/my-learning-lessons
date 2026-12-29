"""启动练习里的服务，扮演负载均衡和提问的人，把 incident.txt 里那几分钟的流量重放一遍。

加 --log 时，按时间顺序打印服务和负载均衡两边的日志。
"""

import asyncio
import sys
import time
from datetime import datetime
from pathlib import Path

import httpx
from lesson_kit import PythonProcess, start_python

LONG = "对比北京和上海的住宿标准"
SHORT = "北京住宿标准"


class Traffic:
    def __init__(self, client: httpx.AsyncClient) -> None:
        self.client = client
        self.lines: list[str] = []  # 负载均衡自己记的日志
        self.count = 0

    def note(self, name: str, request: str, text: str) -> None:
        now = datetime.now()
        stamp = f"{now:%H:%M:%S}.{now.microsecond // 1000:03d}"
        self.lines.append(f"{stamp} {name:<9} {request:<3} {text}")

    async def ask(self, user: str, text: str) -> tuple[int, float, dict[str, object]]:
        self.count += 1
        request = f"r{self.count}"
        started = time.monotonic()
        response = await self.client.post(
            "/ask", json={"user": user, "text": text}, headers={"x-request-id": request}
        )
        return response.status_code, time.monotonic() - started, response.json()

    async def probe(self, stopped: asyncio.Event) -> int:
        """每 0.15 秒查一次健康检查，0.2 秒没有答复就记成超时。连续三次就把实例摘掉。"""
        failed = in_a_row = 0
        while not stopped.is_set():
            try:
                await self.client.get("/healthz", timeout=0.2)
                if in_a_row >= 3:
                    self.note("balancer", "-", "healthz ok, instance back")
                in_a_row = 0
            except httpx.TimeoutException:
                failed += 1
                in_a_row += 1
                self.note("balancer", "-", f"healthz timeout 200ms ({in_a_row})")
                if in_a_row == 3:
                    self.note("balancer", "-", "instance removed")
            await asyncio.sleep(0.15)
        return failed


async def health_while_asking(traffic: Traffic) -> None:
    print("第 1 幕　四个人先后提问，负载均衡一直在查健康检查")
    stopped = asyncio.Event()
    probing = asyncio.create_task(traffic.probe(stopped))
    asking = []
    for _ in range(4):
        asking.append(asyncio.create_task(traffic.ask("mei", SHORT)))
        await asyncio.sleep(0.05)
    results = await asyncio.gather(*asking)
    stopped.set()
    failed = await probing
    print(f"  提问：{'、'.join(str(status) for status, _, _ in results)}")
    print(f"  健康检查：{'每次都按时答复' if failed == 0 else '有超时，实例会被摘掉'}")


async def slots_after_timeout(traffic: Traffic) -> None:
    print("第 2 幕　两个要写很久的问题超时以后，马上又来了两个普通问题")
    slow = await asyncio.gather(*(traffic.ask("mei", LONG) for _ in range(2)))
    print(f"  写很久的：{'、'.join(str(status) for status, _, _ in slow)}")
    print(f"  返回得及时：{'是' if all(spent < 2 for _, spent, _ in slow) else '否'}")
    quick = await asyncio.gather(*(traffic.ask("mei", SHORT) for _ in range(2)))
    print(f"  紧接着的：{'、'.join(str(status) for status, _, _ in quick)}")
    await asyncio.sleep(2.5)  # 等模型那边都结束
    status, _, _ = await traffic.ask("mei", SHORT)
    print(f"  过一会再问：{status}")


async def scope(traffic: Traffic) -> None:
    print("第 3 幕　lin 只能读差旅库，mei 还能读财务库，问同一句话")
    for user in ("lin", "mei"):
        _, _, body = await traffic.ask(user, SHORT)
        sources = body.get("sources")
        found = "、".join(sources) if isinstance(sources, list) else ""
        print(f"  {user}：{found or '没有找到依据'}")


async def play(url: str) -> list[str]:
    async with httpx.AsyncClient(base_url=url, trust_env=False, timeout=10) as client:
        traffic = Traffic(client)
        for act in (health_while_asking, slots_after_timeout, scope):
            await act(traffic)
        return traffic.lines


def merged(server: PythonProcess, balancer: list[str]) -> list[str]:
    logged = [line for line in server.stdout.splitlines() if line[:2].isdigit()]
    return sorted([*logged, *balancer], key=lambda line: line[:12])


def main() -> None:
    with start_python(["server.py"], cwd=Path.cwd(), ready=r"服务地址 (http://\S+)") as server:
        match = server.wait_for(r"服务地址 (http://\S+)")
        balancer = asyncio.run(play(match[1]))
        time.sleep(0.2)
        if "--log" in sys.argv:
            print()
            for number, line in enumerate(merged(server, balancer), start=1):
                print(f"{number:>3}  {line}")


if __name__ == "__main__":
    main()
