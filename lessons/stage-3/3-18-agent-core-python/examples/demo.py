"""在另一个终端启动课程示例后，观察断线、续传和取消。"""

import argparse
import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import aclosing
from typing import cast

import httpx


class DemoIncomplete(Exception):
    """当前练习进度还不能演示这一幕。"""


def check_response(response: httpx.Response) -> None:
    if response.is_success:
        return
    detail = "请先完成当前接口的练习"
    if response.is_stream_consumed:
        try:
            detail = str(response.json()["error"]["message"])
        except (ValueError, KeyError, TypeError):
            pass
    raise DemoIncomplete(f"HTTP {response.status_code}，{detail}")


async def create_run(client: httpx.AsyncClient, prompt: str) -> tuple[str, str]:
    response = await client.post("/v1/runs", json={"input": prompt})
    check_response(response)
    run = response.json()["run"]
    return str(run["id"]), str(run["status"])


async def events(
    client: httpx.AsyncClient, path: str, after: int | None = None
) -> AsyncGenerator[dict[str, object], None]:
    headers = {} if after is None else {"Last-Event-ID": str(after)}
    async with client.stream("GET", path, headers=headers) as response:
        if not response.is_success:
            await response.aread()
        check_response(response)
        data: list[str] = []
        async for line in response.aiter_lines():
            if line.startswith("data:"):
                data.append(line.removeprefix("data:").removeprefix(" "))
            elif not line and data:
                yield cast(dict[str, object], json.loads("\n".join(data)))
                data.clear()


# region 断开和续传
async def replay(client: httpx.AsyncClient) -> None:
    print("第 2 幕　断开只结束这次订阅")
    run_id, created_status = await create_run(client, "你好")
    path = f"/v1/runs/{run_id}/events"
    first_seq = None
    async with aclosing(events(client, path)) as initial:
        async for event in initial:
            if event["type"] == "message.delta":
                first_seq = int(str(event["seq"]))
                break
    if first_seq is None:
        raise DemoIncomplete("没有收到模型文字")
    print(f"创建快照：{created_status}；接收序号 {first_seq} 后关闭连接")

    async with aclosing(events(client, path, first_seq)) as resumed:
        received = [event async for event in resumed]
    if not received:
        raise DemoIncomplete("重连时没有收到事件")
    print(f"重连收到序号：{', '.join(str(event['seq']) for event in received)}")
    print(f"最后一个事件：{received[-1]['type']}")
    response = await client.get(path, headers={"Last-Event-ID": str(received[-1]["seq"])})
    print(f"再次重连：HTTP {response.status_code}")


# endregion 断开和续传


async def cancel(client: httpx.AsyncClient) -> None:
    print("第 3 幕　取消结束后台任务")
    run_id, _ = await create_run(client, "[[scenario:tool-approval]] 记一条笔记")
    path = f"/v1/runs/{run_id}"
    waiting = False
    async with aclosing(events(client, f"{path}/events")) as initial:
        async for event in initial:
            if event["type"] == "tool.approval_required":
                waiting = True
                break
    if not waiting:
        raise DemoIncomplete("没有进入等待确认状态")
    response = await client.post(f"{path}/cancel")
    check_response(response)
    print(f"取消后状态：{response.json()['run']['status']}")
    async with aclosing(events(client, f"{path}/events")) as replayed:
        received = [event["type"] async for event in replayed]
    if not received:
        raise DemoIncomplete("没有补发取消事件")
    print(f"补发的最后一个事件：{received[-1]}")


async def run(port: int) -> None:
    async with httpx.AsyncClient(
        base_url=f"http://127.0.0.1:{port}",
        headers={"Authorization": "Bearer demo-key"},
        trust_env=False,
    ) as client:
        print("第 1 幕　服务能接收请求")
        health = await client.get("/healthz")
        check_response(health)
        print(f"GET /healthz：HTTP {health.status_code}")
        try:
            async with asyncio.timeout(12):
                await replay(client)
                await cancel(client)
        except DemoIncomplete as error:
            print(f"这一幕还没就绪：{error}")
        except (TimeoutError, httpx.TimeoutException):
            print("没有等到下一个事件。继续实现事件流或执行器后，再运行示例。")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4020)
    args = parser.parse_args()
    try:
        asyncio.run(run(args.port))
    except httpx.ConnectError:
        raise SystemExit("请先运行 pnpm lesson demo 3.18，再在另一个终端运行本脚本。") from None


if __name__ == "__main__":
    main()
