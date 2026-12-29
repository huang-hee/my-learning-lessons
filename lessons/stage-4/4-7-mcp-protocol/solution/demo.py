"""逐行查看一个 MCP 客户端和本机服务之间的真实收发。"""

from probe import Probe, envelope


def main() -> None:
    probe = Probe()
    print("第 1 幕　问服务支持什么")
    probe.ask("server/discover", full=True)

    print("第 2 幕　列出工具并调用")
    probe.ask("tools/list")
    probe.ask("tools/call", name="daily_allowance", arguments={"city": "杭州"})

    print("第 3 幕　读取资源，展开提示词")
    probe.ask("resources/list")
    probe.ask("resources/read", uri="policy://travel/domestic")
    probe.ask("prompts/list")
    probe.ask("prompts/get", name="check_claim", arguments={"city": "上海"})

    print("第 4 幕　三种失败")
    probe.ask("tools/call", name="daily_allowance", arguments={"city": "苏州"})
    probe.ask("tools/call", name="no_such_tool")
    probe.ask("tools/list", meta=envelope("2025-11-25"), full=True)

    print("第 5 幕　关闭服务的 stdin，等它退出")
    print(f"服务退出码：{probe.close()}")


if __name__ == "__main__":
    main()
