"""调用两次，中间把服务进程换掉：旧协议要重新握手，新协议接着用。"""

import json
import sys
from pathlib import Path

import use_solution  # noqa: F401
from probe import SERVER, Probe

LEGACY = Path(__file__).with_name("legacy_server.py")


# region restart
def call(probe: Probe) -> str:
    reply = probe.ask("tools/call", name="daily_allowance", arguments={"city": "成都"})
    if "error" in reply:
        return f"error {json.dumps(reply['error'], ensure_ascii=False)}"
    return "成功"


def main() -> None:
    for title, server in (("2025-11-25", LEGACY), ("2026-07-28", SERVER)):
        command = [sys.executable, str(server)]
        print(title)
        with Probe(command, quiet=True) as probe:
            if server is LEGACY:
                probe.ask("initialize", protocolVersion="2025-11-25", capabilities={})
            print(f"  第一个进程：{call(probe)}")
        with Probe(command, quiet=True) as probe:
            print(f"  重启之后直接调用：{call(probe)}")


# endregion restart


if __name__ == "__main__":
    main()
