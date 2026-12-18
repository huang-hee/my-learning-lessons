"""只在回环地址监听的知识库服务。"""

import argparse
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from policy_answer import answer_question
from policy_docs import Document, split_markdown
from policy_retrieval import rank
from policy_store import Store
from samples import DOCUMENTS

BASE = "/v1/knowledge-bases"
KNOWLEDGE_BASES = {"travel": "差旅制度", "finance": "财务制度"}
# 固定的本地演示身份。知识库读权限来自成员身份，字典值表示是否可写。
MEMBERSHIPS = {
    "demo-travel-editor": {"travel": True},
    "demo-travel-reader": {"travel": False},
    "demo-finance-editor": {"finance": True},
}
ID = r"[a-z0-9][a-z0-9-]{0,63}"
ASK = re.compile(rf"{BASE}/({ID})/ask")
UPLOAD = re.compile(rf"{BASE}/({ID})/documents/({ID})")
SOURCE = re.compile(rf"{BASE}/({ID})/documents/({ID})/([1-9][0-9]{{0,18}})")
MAX_VERSION = (1 << 53) - 1
MAX_BODY = 256 * 1024


class HTTPProblem(Exception):
    def __init__(self, status: int, code: str) -> None:
        super().__init__(code)
        self.status = status
        self.code = code


def require_member(memberships: dict[str, bool], kb_id: str, *, write: bool = False) -> None:
    if kb_id not in memberships:
        raise HTTPProblem(404, "not_found")
    if write and not memberships[kb_id]:
        raise HTTPProblem(403, "forbidden")


def require_text(value: object, max_length: int) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > max_length:
        raise HTTPProblem(400, "invalid_body")
    try:
        value.encode("utf-8")
    except UnicodeEncodeError as error:
        raise HTTPProblem(400, "invalid_body") from error
    return value


class KnowledgeHandler(BaseHTTPRequestHandler):
    store: Store
    timeout = 5

    def do_GET(self) -> None:
        self.dispatch("GET")

    def do_PUT(self) -> None:
        self.dispatch("PUT")

    def do_POST(self) -> None:
        self.dispatch("POST")

    def dispatch(self, method: str) -> None:
        try:
            status, data = self.route(method, self.path.partition("?")[0])
        except HTTPProblem as error:
            status, data = error.status, {"error": error.code}
        self.reply(status, data)

    def reply(self, status: int, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        self.end_headers()
        self.wfile.write(raw)

    def body(self) -> dict[str, object]:
        content_type = self.headers.get("Content-Type", "").partition(";")[0].strip().lower()
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(lengths) != 1:
            raise HTTPProblem(400, "invalid_body")
        size = lengths[0]
        if content_type != "application/json" or not re.fullmatch(r"[0-9]{1,9}", size):
            raise HTTPProblem(400, "invalid_body")
        if int(size) > MAX_BODY:
            raise HTTPProblem(413, "body_too_large")
        try:
            raw = self.rfile.read(int(size))
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError, RecursionError) as error:
            raise HTTPProblem(400, "invalid_body") from error
        if len(raw) != int(size) or not isinstance(value, dict):
            raise HTTPProblem(400, "invalid_body")
        return value

    def caller(self) -> dict[str, bool]:
        headers = self.headers.get_all("Authorization", [])
        if len(headers) == 1:
            scheme, _, token = headers[0].partition(" ")
            if scheme.lower() == "bearer" and token.strip() in MEMBERSHIPS:
                return MEMBERSHIPS[token.strip()]
        raise HTTPProblem(401, "unauthorized")

    def upload(self, kb_id: str, doc_id: str) -> tuple[int, object]:
        data = self.body()
        title = require_text(data.get("title"), 120).strip()
        markdown = require_text(data.get("markdown"), 20_000)
        version = data.get("version")
        if (
            not isinstance(version, int)
            or isinstance(version, bool)
            or not 1 <= version <= MAX_VERSION
        ):
            raise HTTPProblem(400, "invalid_body")
        document = Document(kb_id, doc_id, title, version, markdown)
        if not split_markdown(document):
            raise HTTPProblem(400, "invalid_body")
        if not self.store.put(document):
            raise HTTPProblem(409, "version_conflict")
        return 201, {"doc_id": doc_id, "version": version}

    def ask(self, kb_id: str) -> tuple[int, object]:
        question = require_text(self.body().get("question"), 240)
        chunks = [chunk for doc in self.store.current(kb_id) for chunk in split_markdown(doc)]
        # 逐一检查这个小库的候选，避免另一条证据被截到榜单外。
        return 200, answer_question(question, rank(question, chunks, limit=len(chunks)))

    def original(self, kb_id: str, doc_id: str, version: int) -> tuple[int, object]:
        document = self.store.get(kb_id, doc_id, version) if version <= MAX_VERSION else None
        if document is None:
            raise HTTPProblem(404, "not_found")
        return 200, {
            "doc_id": document.doc_id,
            "title": document.title,
            "version": document.version,
            "markdown": document.markdown,
        }

    def route(self, method: str, path: str) -> tuple[int, object]:
        if method == "GET" and path == "/health":
            return 200, {"status": "ok"}
        if path != BASE and not path.startswith(BASE + "/"):
            raise HTTPProblem(404, "not_found")
        memberships = self.caller()
        if method == "GET" and path == BASE:
            return 200, {
                "knowledge_bases": [
                    {"id": kb_id, "title": KNOWLEDGE_BASES[kb_id], "can_write": can_write}
                    for kb_id, can_write in memberships.items()
                ]
            }
        if method == "PUT" and (match := UPLOAD.fullmatch(path)):
            kb_id, doc_id = match.groups()
            require_member(memberships, kb_id, write=True)
            return self.upload(kb_id, doc_id)
        if method == "POST" and (match := ASK.fullmatch(path)):
            (kb_id,) = match.groups()
            require_member(memberships, kb_id)
            return self.ask(kb_id)
        if method == "GET" and (match := SOURCE.fullmatch(path)):
            kb_id, doc_id, version = match.groups()
            require_member(memberships, kb_id)
            return self.original(kb_id, doc_id, int(version))
        raise HTTPProblem(404, "not_found")

    def log_request(self, code: int | str = "-", size: int | str = "-") -> None:
        # 演示输出专注业务结果，不记录请求路径、正文或身份。
        pass


def create_server(path: Path, *, port: int = 0, seed: bool = False) -> ThreadingHTTPServer:
    database = Store(path)
    if seed:
        for document in DOCUMENTS:
            database.put(document)

    class Handler(KnowledgeHandler):
        store = database

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--port", type=int, default=4120)
    parser.add_argument("--seed", action="store_true")
    args = parser.parse_args()
    with create_server(args.db, port=args.port, seed=args.seed) as server:
        print(f"知识库服务：http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
