import argparse
import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from mcp import ClientSession
from mcp.types import TextContent

from examples.client import connect
from examples.sample_data import seed_reports


async def show(session: ClientSession, report_id: str, **extra: str) -> None:
    result = await session.call_tool("get_report", {"report_id": report_id, **extra})
    if result.isError:
        messages = [block.text for block in result.content if isinstance(block, TextContent)]
        print(f"{report_id} → 工具错误：{' '.join(messages)}")
    else:
        print(f"{report_id} → {json.dumps(result.structuredContent, ensure_ascii=False)}")


# region demo
async def main(server_dir: Path) -> None:
    with TemporaryDirectory(prefix="mll-reports-") as scratch:
        db_path = Path(scratch) / "报销 # 练习.sqlite"
        seed_reports(db_path)
        print("① 连接本地 MCP Server")
        async with connect(server_dir, db_path, "xiaolin") as (session, initialized):
            tools = await session.list_tools()
            print(f"协议版本：{initialized.protocolVersion}")
            print("工具：" + "、".join(tool.name for tool in tools.tools))
            if not any(tool.name == "get_report" for tool in tools.tools):
                print("请先在 create_server 中注册 get_report")
                return
            print("② 普通编号和带引号的编号")
            await show(session, "BX-07")
            await show(session, "BX'08")
            print("③ 只查启动时绑定的归属")
            await show(session, "BX-09", owner="xiaoyu")
            await show(session, "BX-00")
        print("④ 数据库故障")
        async with connect(server_dir, db_path.with_name("不存在.sqlite"), "xiaolin") as (
            session,
            _,
        ):
            await show(session, "BX-07")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="运行临时报销单 MCP 示例")
    parser.add_argument("server_dir", type=Path)
    args = parser.parse_args()
    asyncio.run(main(args.server_dir))
# endregion demo
