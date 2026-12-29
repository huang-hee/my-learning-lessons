"""客户端不知道对方是新是旧时，先探一下再决定怎么说话。"""

import sys
from pathlib import Path

import use_solution  # noqa: F401
from probe import SERVER, VERSION, Probe

LEGACY = Path(__file__).with_name("legacy_server.py")
UNSUPPORTED = -32022


# region connect
def connect(probe: Probe) -> str:
    reply = probe.ask("server/discover")
    result = reply.get("result")
    if isinstance(result, dict) and VERSION in result.get("supportedVersions", []):
        return f"按 {VERSION} 说话，之后每个请求自带 _meta"
    error = reply.get("error")
    if isinstance(error, dict) and error.get("code") == UNSUPPORTED:
        return f"对方是新版，但版本对不上，它支持 {error['data']['supported']}"
    probe.ask("initialize", protocolVersion="2025-11-25", capabilities={})
    probe.send(b'{"jsonrpc": "2.0", "method": "notifications/initialized"}')
    return "对方是旧版，改用 initialize 握手"


# endregion connect


def main() -> None:
    for server in (SERVER, LEGACY):
        print(server.name)
        with Probe([sys.executable, str(server)], quiet=True) as probe:
            print(f"  {connect(probe)}")
    print("只会旧版的客户端，直接向 server.py 发 initialize")
    with Probe(quiet=True) as probe:
        reply = probe.ask("initialize", meta={}, protocolVersion="2025-11-25", capabilities={})
        error = reply["error"]
        assert isinstance(error, dict)
        print(f"  error {error['code']} {error['message']}")


if __name__ == "__main__":
    main()
