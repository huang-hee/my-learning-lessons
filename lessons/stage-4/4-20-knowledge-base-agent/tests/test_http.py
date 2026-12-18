import json
from collections.abc import Iterator
from contextlib import closing, contextmanager
from http.client import HTTPConnection, HTTPResponse
from http.server import ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread
from types import ModuleType
from unittest.mock import Mock

import pytest
from lesson_kit import assert_equal

BASE = "/v1/knowledge-bases"
TRAVEL = BASE + "/travel"
FINANCE = BASE + "/finance"
EDITOR = "demo-travel-editor"
READER = "demo-travel-reader"
FINANCE_EDITOR = "demo-finance-editor"


@contextmanager
def running(api: ModuleType, db_path: Path, *, seed: bool = False) -> Iterator[ThreadingHTTPServer]:
    with api.create_server(db_path, port=0, seed=seed) as server:
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        worker.start()
        try:
            yield server
        finally:
            server.shutdown()
            worker.join()


@pytest.fixture
def server(api: ModuleType, tmp_path: Path) -> Iterator[ThreadingHTTPServer]:
    with running(api, tmp_path / "isolated.sqlite", seed=True) as service:
        yield service


@pytest.fixture
def port(server: ThreadingHTTPServer) -> int:
    return server.server_port


def http(
    port: int,
    method: str,
    path: str,
    *,
    token: str | None = None,
    json_body: object = None,
    raw_body: bytes | None = None,
) -> tuple[int, dict[str, object]]:
    headers = {"Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    body = json.dumps(json_body).encode("utf-8") if json_body is not None else None
    if raw_body is not None:
        body = raw_body
    with closing(HTTPConnection("127.0.0.1", port, timeout=3)) as client:
        client.request(method, path, body=body, headers=headers)
        response = client.getresponse()
        data: dict[str, object] = json.loads(response.read())
        return response.status, data


def buffered_ask(server: ThreadingHTTPServer, body: bytes) -> tuple[int, dict[str, object]]:
    # 服务可按请求头提前拒绝。用内存流承载完整请求，避免未读的 TCP 正文导致连接重置。
    headers = (
        f"POST {TRAVEL}/ask HTTP/1.1\r\n"
        "Host: 127.0.0.1\r\n"
        "Connection: close\r\n"
        f"Authorization: Bearer {READER}\r\n"
        "Content-Type: application/json\r\n"
        f"Content-Length: {len(body)}\r\n\r\n"
    )
    with BytesIO(headers.encode("ascii") + body) as incoming, BytesIO() as outgoing:
        request = Mock()
        request.makefile.return_value = incoming
        request.sendall.side_effect = outgoing.write
        server.finish_request(request, ("127.0.0.1", 0))

        outgoing.seek(0)
        response_stream = Mock()
        response_stream.makefile.return_value = outgoing
        with closing(HTTPResponse(response_stream)) as response:
            response.begin()
            data: dict[str, object] = json.loads(response.read())
            return response.status, data


def test_health(port: int) -> None:
    """服务启动后健康路由可在本机访问"""
    assert_equal(
        "检查无需登录的健康路由",
        expected=(200, {"status": "ok"}),
        actual=http(port, "GET", "/health"),
    )


def test_memberships(port: int) -> None:
    """列表只返回当前身份所属的知识库和权限"""
    readers = http(port, "GET", BASE, token=READER)
    editors = http(port, "GET", BASE, token=FINANCE_EDITOR)
    assert_equal(
        "同一 URL 随身份返回不同可见集合",
        expected=(
            (200, {"knowledge_bases": [{"id": "travel", "title": "差旅制度", "can_write": False}]}),
            (200, {"knowledge_bases": [{"id": "finance", "title": "财务制度", "can_write": True}]}),
        ),
        actual=(readers, editors),
    )


def test_auth_before_body(port: int) -> None:
    """没有有效身份时先返回 401，权限不足时不读取请求正文"""
    invalid = http(port, "POST", TRAVEL + "/ask", token="unknown", raw_body=b"{")
    reader = http(port, "PUT", TRAVEL + "/documents/never", token=READER, raw_body=b"{")
    assert_equal(
        "坏 JSON 不应抢在身份或写权限检查之前报错",
        expected=((401, {"error": "unauthorized"}), (403, {"error": "forbidden"})),
        actual=(invalid, reader),
    )


def test_other_namespace(port: int) -> None:
    """越权提问、上传和读取原文统一表现为资源不可见"""
    blocked = [
        http(port, method, FINANCE + path, token=EDITOR, raw_body=b"{" if method != "GET" else None)
        for method, path in (
            ("POST", "/ask"),
            ("PUT", "/documents/expense-policy"),
            ("GET", "/documents/expense-policy/1"),
        )
    ]
    absent = http(port, "GET", BASE + "/unknown/documents/expense-policy/1", token=EDITOR)
    assert_equal(
        "同一个有效身份访问其他库和不存在的知识库时结果不能暴露差别",
        expected=[(404, {"error": "not_found"})] * 4,
        actual=[*blocked, absent],
    )


def test_bad_body(server: ThreadingHTTPServer) -> None:
    """空问题、布尔版本、超大版本和没有正文的 Markdown 都被拒绝"""
    port = server.server_port
    assert_equal(
        "JSON 的 true 不应被 Python 当成版本 1",
        expected=[(400, {"error": "invalid_body"})] * 4,
        actual=[
            http(port, "POST", TRAVEL + "/ask", token=READER, json_body={"question": " "}),
            *[
                http(
                    port,
                    "PUT",
                    TRAVEL + f"/documents/{doc_id}",
                    token=EDITOR,
                    json_body={"title": "附录", "version": version, "markdown": text},
                )
                for doc_id, version, text in (
                    ("bool-version", True, "制度"),
                    ("big-version", 2**53, "制度"),
                    ("no-paragraph", 1, "## 住宿标准\n\n```text\n示例\n```"),
                )
            ],
        ],
    )
    body = json.dumps({"question": "审批金额"}, ensure_ascii=False).encode("utf-8")
    at_limit = body.ljust(256 * 1024, b" ")
    ask_path = TRAVEL + "/ask"
    assert_equal(
        "同一份 JSON 补空格到 256 KiB 时正常处理，多 1 字节就返回 413。检查请求体的字节上限",
        expected=(
            (200, {"status": "refused", "answer": None, "reason": "no_evidence", "citations": []}),
            (413, {"error": "body_too_large"}),
        ),
        actual=(
            http(port, "POST", ask_path, token=READER, raw_body=at_limit),
            buffered_ask(server, at_limit + b" "),
        ),
    )


def test_ingest_reopen(api: ModuleType, tmp_path: Path) -> None:
    """上传新版本后重启服务，提问使用新版且历史引用仍可打开"""
    path = tmp_path / "reopen.sqlite"
    data = {"title": "更新", "version": 7, "markdown": "## 住宿标准\n住宿每晚最高报销 777 元。"}
    upload_path = TRAVEL + "/documents/expense-policy"
    with running(api, path, seed=True) as server:
        port = server.server_port
        created = http(port, "PUT", upload_path, token=EDITOR, json_body=data)
        duplicate = http(port, "PUT", upload_path, token=EDITOR, json_body=data)
    with running(api, path, seed=True) as server:
        port = server.server_port
        found = http(
            port, "POST", TRAVEL + "/ask", token=READER, json_body={"question": "TRAVEL-07"}
        )
        old = http(port, "GET", upload_path + "/2", token=READER)
        new = http(port, "GET", upload_path + "/7", token=READER)
    assert_equal(
        "同一政策更新与重启后，旧版和新版分别有稳定的地址",
        expected=(
            (201, {"doc_id": "expense-policy", "version": 7}),
            (409, {"error": "version_conflict"}),
        ),
        actual=(created, duplicate),
    )
    assert_equal(
        "问答只能检索当前版，旧制度保留给历史引用",
        expected=(200, "住宿每晚最高报销 777 元。", 200, True, 200, data["markdown"]),
        actual=(
            found[0],
            found[1].get("answer"),
            old[0],
            "650 元" in str(old[1].get("markdown")),
            new[0],
            new[1].get("markdown"),
        ),
    )


def test_search_scope(port: int) -> None:
    """只在当前知识库检索，并返回业务回答或可解释的拒答"""
    question = {"question": "审批金额"}
    blocked = http(port, "POST", TRAVEL + "/ask", token=READER, json_body=question)
    allowed = http(port, "POST", FINANCE + "/ask", token=FINANCE_EDITOR, json_body=question)
    assert_equal(
        "差旅成员看不到财务政策，但财务成员问同一问题可以回答",
        expected=(
            (200, {"status": "refused", "answer": None, "reason": "no_evidence", "citations": []}),
            (200, "单笔超过 3000 元须财务主管审批。"),
        ),
        actual=(blocked, (allowed[0], allowed[1].get("answer"))),
    )
    upload_path = TRAVEL + "/documents/expense-policy"
    uploaded = http(
        port,
        "PUT",
        upload_path,
        token=EDITOR,
        json_body={
            "title": "两地住宿",
            "version": 3,
            "markdown": "## 住宿标准\n城区最高 515 元。\n\n郊区最高 335 元。",
        },
    )
    assert_equal(
        "上传含有两段住宿规则的当前版本，供随后提问",
        expected=(201, {"doc_id": "expense-policy", "version": 3}),
        actual=uploaded,
    )
    assert_equal(
        "两段分别适用于不同地区。若 HTTP 提问只返回榜首的答案，检查是否把候选截为一段",
        expected=(
            200,
            {"status": "refused", "answer": None, "reason": "ambiguous", "citations": []},
        ),
        actual=http(
            port, "POST", TRAVEL + "/ask", token=READER, json_body={"question": "住宿上限"}
        ),
    )
