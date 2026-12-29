import argparse
import asyncio
import json
import sys
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory

from mcp import Client
from mcp.types import TextContent
from starlette.applications import Starlette

from examples.client import connect, connect_http
from examples.issuer import ISSUER, Issuer
from examples.local_http import serve
from examples.sample_data import seed_reports


async def show(client: Client, report_id: str, **extra: str) -> None:
    result = await client.call_tool("get_report", {"report_id": report_id, **extra})
    if result.is_error:
        messages = [block.text for block in result.content if isinstance(block, TextContent)]
        print(f"{report_id} → 工具错误：{' '.join(messages)}")
    else:
        print(f"{report_id} → {json.dumps(result.structured_content, ensure_ascii=False)}")


# region http
async def over_http(server_dir: Path, db_path: Path) -> None:
    sys.path.insert(0, str(server_dir))
    module = import_module("reports_server")
    issuer = Issuer()

    def build(url: str) -> Starlette:
        rules = module.TokenRules(issuer=ISSUER, resource=url, public_key=issuer.public_key)
        app = module.create_http_app(db_path, rules)
        assert isinstance(app, Starlette)
        return app

    async with serve(build) as url:
        for user in ("xiaolin", "xiaoyu"):
            async with connect_http(url, issuer.issue(user, url)) as client:
                print(f"{user} 的令牌：", end="")
                await show(client, "BX-07")


# endregion http


async def main(server_dir: Path) -> None:
    with TemporaryDirectory(prefix="mll-reports-") as scratch:
        db_path = Path(scratch) / "报销 # 练习.sqlite"
        seed_reports(db_path)
        print("第 1 幕　启动本机服务，看有哪些工具")
        async with connect(server_dir, db_path, "xiaolin") as client:
            tools = (await client.list_tools()).tools
            print(f"协议版本：{client.protocol_version}")
            print("工具：" + "、".join(tool.name for tool in tools))
            if not any(tool.name == "get_report" for tool in tools):
                print("先在 create_server 里注册 get_report")
                return
            print("第 2 幕　普通编号和带引号的编号")
            await show(client, "BX-07")
            await show(client, "BX'08")
            print("第 3 幕　别人的报销单，和不存在的报销单")
            await show(client, "BX-09", owner="xiaoyu")
            await show(client, "BX-00")
        print("第 4 幕　数据库文件不见了")
        async with connect(server_dir, db_path.with_name("不存在.sqlite"), "xiaolin") as client:
            await show(client, "BX-07")
        print("第 5 幕　放到 HTTP 上，两个人各用自己的令牌")
        try:
            await over_http(server_dir, db_path)
        except NotImplementedError as error:
            print(error)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="运行临时报销单 MCP 示例")
    parser.add_argument("server_dir", type=Path)
    args = parser.parse_args()
    asyncio.run(main(args.server_dir))
