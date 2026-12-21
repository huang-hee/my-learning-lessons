import base64
import binascii
import hmac
import json
import logging
import os
import re
import sqlite3
from collections.abc import Mapping
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address
from urllib.parse import parse_qs, urlsplit

from models import Scope
from store import KnowledgeStore
from validation import (
    IDENTIFIER,
    VERSION,
    KnowledgeError,
    document_text,
    identifier,
    invalid,
    limited_text,
    not_found,
    positive_version,
)

PREFIX = "/v1/knowledge"
DOCUMENT = re.compile(rf"{PREFIX}/documents/([A-Za-z0-9_-]+)(/rollback)?")
CONTENT_LENGTH = re.compile(r"[0-9]{1,10}")
MAX_BODY_BYTES = 64 * 1024
LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class EdgeContext:
    request_id: str
    tenant_id: str
    subject_id: str
    scopes: list[str]

    def scope(self, workspace_id: str) -> Scope:
        return Scope(self.tenant_id, self.subject_id, workspace_id)

    def require(self, scope: str) -> None:
        if scope not in self.scopes:
            raise KnowledgeError(403, "forbidden", "当前身份缺少操作权限")


class KnowledgeServer(ThreadingHTTPServer):
    def __init__(self, host: str, port: int, store: KnowledgeStore, token: str):
        if not IPv4Address(host).is_loopback:
            raise ValueError("HOST 必须是 IPv4 回环地址")
        if not token.strip():
            raise ValueError("必须设置 KNOWLEDGE_INTERNAL_TOKEN")
        self.store = store
        self.token = token.encode("latin-1")
        super().__init__((host, port), KnowledgeHandler)


class KnowledgeHandler(BaseHTTPRequestHandler):
    timeout = 10

    def do_GET(self) -> None:
        self._handle()

    def do_POST(self) -> None:
        self._handle()

    def _handle(self) -> None:
        request_id = "unknown"
        try:
            if self.command == "GET" and self.path == "/healthz":
                self._json(200, {"ok": True})
                return
            context = self._context()
            request_id = context.request_id
            status, body = self._dispatch(context)
            self._json(status, body)
        except KnowledgeError as error:
            self._error(request_id, error)
        except (BrokenPipeError, ConnectionResetError):
            # 请求方已断开连接，无法发送响应。
            return
        except sqlite3.OperationalError:
            LOGGER.exception("知识库数据库不可用")
            self._error(
                request_id,
                KnowledgeError(503, "upstream_unavailable", "知识库暂时不可用", retryable=True),
            )
        except Exception:
            LOGGER.exception("知识服务内部错误")
            self._error(request_id, KnowledgeError(500, "internal_error", "知识服务内部错误"))

    @property
    def knowledge(self) -> KnowledgeServer:
        assert isinstance(self.server, KnowledgeServer)
        return self.server

    def _dispatch(self, context: EdgeContext) -> tuple[int, dict[str, object]]:
        try:
            url = urlsplit(self.path)
        except ValueError as error:
            raise invalid("path") from error
        if url.scheme or url.netloc or url.fragment:
            raise invalid("path")
        store = self.knowledge.store
        if self.command == "GET":
            context.require("runs:read")
            if url.path == f"{PREFIX}/documents":
                query = self._query(url.query, {"workspaceId"})
                scope = context.scope(identifier(query["workspaceId"], "workspaceId"))
                return 200, {
                    "documents": store.list_documents(scope),
                    "canWrite": "runs:write" in context.scopes,
                }
            document = DOCUMENT.fullmatch(url.path)
            if document and document[2] is None:
                query = self._query(url.query, {"workspaceId", "version"})
                scope = context.scope(identifier(query["workspaceId"], "workspaceId"))
                version_text = query["version"]
                if not VERSION.fullmatch(version_text):
                    raise invalid("version")
                return 200, dict(store.get_document(scope, document[1], int(version_text)))
            raise not_found()

        if url.query:
            raise invalid("query")
        if url.path == f"{PREFIX}/documents":
            context.require("runs:write")
            body = self._body({"workspaceId", "title", "text"})
            scope = context.scope(identifier(body["workspaceId"], "workspaceId"))
            return 201, {
                "document": store.import_document(
                    scope, limited_text(body["title"], "title", 80), document_text(body["text"])
                )
            }
        document = DOCUMENT.fullmatch(url.path)
        if document and document[2] == "/rollback":
            context.require("runs:write")
            body = self._body({"workspaceId", "version"})
            scope = context.scope(identifier(body["workspaceId"], "workspaceId"))
            version = positive_version(body["version"])
            return 200, {"document": store.rollback(scope, document[1], version)}
        if url.path == f"{PREFIX}/search":
            context.require("runs:read")
            body = self._body({"workspaceId", "question"})
            scope = context.scope(identifier(body["workspaceId"], "workspaceId"))
            question = limited_text(body["question"], "question", 300)
            return 200, dict(store.search(scope, question))
        if url.path == f"{PREFIX}/plans":
            context.require("runs:read")
            body = self._body({"workspaceId", "answerId", "title"})
            scope = context.scope(identifier(body["workspaceId"], "workspaceId"))
            answer_id = identifier(body["answerId"], "answerId")
            title = limited_text(body["title"], "title", 80)
            return 200, {"plan": store.plan(scope, answer_id, title)}
        raise not_found()

    def _context(self) -> EdgeContext:
        unauthorized = KnowledgeError(401, "unauthorized", "缺少有效的知识服务凭据或 Edge 上下文")
        token = self.headers.get_all("x-knowledge-token", [])
        if len(token) != 1 or not hmac.compare_digest(
            token[0].encode("latin-1"), self.knowledge.token
        ):
            raise unauthorized
        headers = self.headers.get_all("x-edge-context", [])
        if len(headers) != 1 or IDENTIFIER.fullmatch(headers[0]) is None:
            raise unauthorized
        encoded = headers[0].encode("ascii")
        try:
            raw = base64.b64decode(
                encoded + b"=" * (-len(encoded) % 4), altchars=b"-_", validate=True
            )
            if base64.urlsafe_b64encode(raw).rstrip(b"=") != encoded:
                raise unauthorized
            context = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
            if isinstance(context, dict):
                request_id = context.get("requestId")
                tenant_id = context.get("tenantId")
                subject_id = context.get("subjectId")
                scopes = context.get("scopes")
                if (
                    isinstance(request_id, str)
                    and isinstance(tenant_id, str)
                    and isinstance(subject_id, str)
                    and all(value.strip() for value in (request_id, tenant_id, subject_id))
                    and isinstance(scopes, list)
                    and all(isinstance(scope, str) and scope.strip() for scope in scopes)
                ):
                    for value in (request_id, tenant_id, subject_id):
                        value.encode("utf-8")
                    return EdgeContext(request_id, tenant_id, subject_id, scopes)
        except (ValueError, binascii.Error, RecursionError) as error:
            raise unauthorized from error
        raise unauthorized

    def _query(self, query: str, fields: set[str]) -> dict[str, str]:
        try:
            values = parse_qs(
                query,
                keep_blank_values=True,
                strict_parsing=True,
                errors="strict",
                max_num_fields=4,
            )
        except ValueError as error:
            raise invalid("query") from error
        _check_fields(values, fields, "query")
        for key, entries in values.items():
            if len(entries) != 1:
                raise invalid(key)
        return {key: entries[0] for key, entries in values.items()}

    def _body(self, fields: set[str]) -> dict[str, object]:
        lengths = self.headers.get_all("content-length", [])
        if (
            self.headers.get_all("transfer-encoding")
            or len(lengths) != 1
            or CONTENT_LENGTH.fullmatch(lengths[0]) is None
        ):
            raise invalid("body")
        length = int(lengths[0])
        if length > MAX_BODY_BYTES:
            raise invalid("body", status=413)
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise invalid("body")
            value = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_fields)
        except (ValueError, RecursionError, TimeoutError) as error:
            raise invalid("body") from error
        if not isinstance(value, dict):
            raise invalid("body")
        _check_fields(value, fields, "body")
        return value

    def _json(self, status: int, body: dict[str, object]) -> None:
        payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _error(self, request_id: str, error: KnowledgeError) -> None:
        payload: dict[str, object] = {
            "code": error.code,
            "message": str(error),
            "requestId": request_id,
            "retryable": error.retryable,
        }
        if error.field is not None:
            payload["details"] = {"field": error.field}
        self._json(error.status, {"error": payload})


def _unique_fields(pairs: list[tuple[str, object]]) -> dict[str, object]:
    values = dict(pairs)
    if len(values) != len(pairs):
        raise ValueError("JSON 字段重复")
    return values


def _check_fields(values: Mapping[str, object], fields: set[str], location: str) -> None:
    missing = sorted(fields - values.keys())
    if missing:
        raise invalid(missing[0])
    if values.keys() - fields:
        # 未知字段不回显，接口也不会接受客户端提交的证据或工具参数。
        raise invalid(location)


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "4312"))
    token = os.environ.get("KNOWLEDGE_INTERNAL_TOKEN", "")
    path = os.environ.get("DB_PATH", "knowledge.sqlite")
    with KnowledgeServer(host, port, KnowledgeStore(path), token) as server:
        LOGGER.info("知识服务监听 %s:%s", *server.server_address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            return


if __name__ == "__main__":
    main()
