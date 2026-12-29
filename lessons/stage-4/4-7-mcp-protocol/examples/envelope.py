"""同一个请求换几种 _meta 发出去；版本不对时按服务给的列表换一个再发。"""

import json

import use_solution  # noqa: F401
from probe import Probe, envelope

META_VERSION = "io.modelcontextprotocol/protocolVersion"


# region envelope
def without(name: str) -> dict[str, object]:
    return {key: value for key, value in envelope().items() if not key.endswith(name)}


def main() -> None:
    cases = {
        "三项都带": envelope(),
        "没带 clientInfo": without("clientInfo"),
        "没带 clientCapabilities": without("clientCapabilities"),
        "没带 protocolVersion": without("protocolVersion"),
        "版本写成 2025-11-25": envelope("2025-11-25"),
    }
    with Probe(quiet=True) as probe:
        for title, meta in cases.items():
            reply = probe.ask("tools/list", meta=meta)
            if "error" not in reply:
                print(f"{title}：成功")
                continue
            print(f"{title}：{json.dumps(reply['error'], ensure_ascii=False)}")


# endregion envelope


if __name__ == "__main__":
    main()
