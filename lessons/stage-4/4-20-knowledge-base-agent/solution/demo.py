"""用临时 SQLite 和真实本地 HTTP 展示三种业务结果。"""

import json
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from knowledge_server import BASE, create_server


def request(
    port: int, method: str, path: str, token: str, data: object = None
) -> tuple[int, dict[str, object]]:
    with closing(HTTPConnection("127.0.0.1", port, timeout=3)) as connection:
        connection.request(
            method,
            path,
            json.dumps(data).encode("utf-8") if data is not None else None,
            {"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        value: dict[str, object] = json.loads(response.read())
        return response.status, value


def main() -> None:
    with (
        TemporaryDirectory() as tmp,
        create_server(Path(tmp) / "policy.sqlite3", seed=True) as server,
    ):
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
        worker.start()
        try:
            port = server.server_port
            token = "demo-travel-reader"
            travel = BASE + "/travel"
            print("第 1 幕　同义问法拿到当前制度")
            status, data = request(
                port, "POST", travel + "/ask", token, {"question": "过夜能报多少？"}
            )
            print(f"HTTP {status}：{data.get('answer') or data.get('error')}")
            citations = data.get("citations")
            if isinstance(citations, list) and citations:
                citation = citations[0]
                print(f"出处：{citation['doc_id']} v{citation['version']} / {citation['section']}")
            print("第 2 幕　当前知识库找不到财务条款")
            status, data = request(port, "POST", travel + "/ask", token, {"question": "审批金额"})
            print(f"HTTP {status}：{data.get('reason') or data.get('error')}")
            print("第 3 幕　换路径也读不到另一个知识库")
            status, data = request(port, "GET", BASE + "/finance/documents/expense-policy/1", token)
            print(f"HTTP {status}：{data.get('error')}")
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
