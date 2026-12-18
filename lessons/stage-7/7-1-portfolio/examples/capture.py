"""从 4.20 参考服务录制差旅知识库的本地 HTTP 证据。"""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

REFERENCE = Path(__file__).resolve().parents[3] / "stage-4/4-20-knowledge-base-agent/solution"
sys.path.insert(0, str(REFERENCE))

from demo import request  # noqa: E402
from knowledge_server import BASE, create_server  # noqa: E402


def capture(port: int) -> dict[str, object]:
    travel = BASE + "/travel"
    document = travel + "/documents/expense-policy"
    calls = {
        "current": ("POST", travel + "/ask", {"question": "过夜能报多少？"}),
        "cited": ("GET", document + "/2", None),
        "history": ("GET", document + "/1", None),
        "missing": ("POST", travel + "/ask", {"question": "审批金额"}),
        "ambiguous": ("POST", travel + "/ask", {"question": "住宿标准和审批金额"}),
        "forbidden": ("GET", BASE + "/finance/documents/expense-policy/1", None),
    }
    records: dict[str, object] = {}
    for case_id, (method, path, body) in calls.items():
        http, result = request(port, method, path, "demo-travel-reader", body)
        records[case_id] = {
            "method": method,
            "path": path,
            "body": body,
            "http": http,
            "result": result,
        }
    return records


def main() -> None:
    with (
        TemporaryDirectory() as temp,
        create_server(Path(temp) / "policy.sqlite3", seed=True) as server,
    ):
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        worker.start()
        try:
            print(json.dumps(capture(server.server_port), ensure_ascii=False, indent=2))
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
