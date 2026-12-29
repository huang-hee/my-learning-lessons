"""看 SDK 从函数签名里生成了什么，以及三种写错的参数怎样被拦下。"""

import asyncio
import json

import use_solution  # noqa: F401
from mcp import Client
from mcp.server import MCPServer
from mcp.types import TextContent
from reports_server import Report, ReportId

# region schema
server = MCPServer("看清单", log_level="CRITICAL")


@server.tool()
def get_report(report_id: ReportId) -> Report:
    """按编号查询当前用户自己的一张报销单，返回审批状态和金额（单位：分）。"""
    print("  函数执行了")
    return {"report_id": report_id, "status": "待审核", "total_cents": 23500}


async def main() -> None:
    async with Client(server) as client:
        tool = (await client.list_tools()).tools[0]
        print("描述：", tool.description)
        print("输入：", json.dumps(tool.input_schema["properties"], ensure_ascii=False))
        print("必填：", tool.input_schema["required"])
        assert tool.output_schema is not None
        print("输出：", list(tool.output_schema["properties"]))
        for arguments in ({"report_id": "BX-07"}, {"report_id": 7}, {"report_id": ""}, {}):
            print(f"调用 {arguments}")
            result = await client.call_tool("get_report", arguments)
            if result.is_error and isinstance(result.content[0], TextContent):
                print("  " + result.content[0].text.splitlines()[2].strip())


# endregion schema


if __name__ == "__main__":
    asyncio.run(main())
