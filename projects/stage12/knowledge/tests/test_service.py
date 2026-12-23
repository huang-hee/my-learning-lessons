import base64
import json
import sqlite3
import threading
import unittest
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from unittest.mock import patch

from ingestion import MAX_CHUNK_LENGTH, chunk_ranges
from models import Chunk, Scope
from plans import MAX_AGENT_INPUT, SCENARIO_PREFIX, validate_note_arguments
from retrieval import RetrievalOutcome, retrieve_with_diagnostics
from server import MAX_BODY_BYTES, KnowledgeServer
from store import MAX_SEARCH_ATTEMPTS, KnowledgeStore
from validation import KnowledgeError

PREFIX = "/v1/knowledge"
DOCUMENTS = f"{PREFIX}/documents"
SEARCH = f"{PREFIX}/search"
PLANS = f"{PREFIX}/plans"
WORKSPACE = "workspace_a"
TITLE = "差旅管理办法"
TEXT = "前言🙂 保留原样\r\n\r\n  第 4.2 条 上海住宿每晚上限 650 元。超出部分须补充说明。\r\n"
QUESTION = "上海住宿每晚上限是多少？"
SLOW_SCOPE = Scope("company_a", "employee_a", WORKSPACE)
DEFAULT_CONTEXT = {
    "requestId": "request_1",
    "tenantId": "company_a",
    "subjectId": "employee_a",
    "scopes": ["runs:read", "runs:write"],
}


class ServiceTest(unittest.TestCase):
    def setUp(self) -> None:
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.db_path = Path(temporary.name) / "knowledge.sqlite"
        self.token = "example-token"
        self.server = KnowledgeServer("127.0.0.1", 0, KnowledgeStore(self.db_path), self.token)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join, 1)
        self.addCleanup(self.server.shutdown)

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, object] | bytes | None = None,
        *,
        context: Mapping[str, object] | None = None,
        auth: bool = True,
        extra_headers: list[tuple[str, str]] | None = None,
        expected: int = 200,
    ) -> dict[str, Any]:
        headers: list[tuple[str, str]] = []
        if auth:
            context_data = json.dumps({**DEFAULT_CONTEXT, **(context or {})}).encode()
            encoded = base64.urlsafe_b64encode(context_data).decode().rstrip("=")
            headers.extend([("x-knowledge-token", self.token), ("x-edge-context", encoded)])
        if body is None:
            payload = None
        else:
            payload = (
                body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
            )
            headers.extend(
                [("content-length", str(len(payload))), ("content-type", "application/json")]
            )
        with closing(HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)) as conn:
            conn.putrequest(method, path)
            for name, value in headers + (extra_headers or []):
                conn.putheader(name, value)
            conn.endheaders(payload)
            response = conn.getresponse()
            data: dict[str, Any] = json.loads(response.read())
        self.assertEqual(response.status, expected, data)
        return data

    def publish(self, text: str = TEXT, title: str = TITLE) -> dict[str, Any]:
        response = self.request(
            "POST",
            DOCUMENTS,
            {"workspaceId": WORKSPACE, "title": title, "text": text},
            expected=201,
        )
        document: dict[str, Any] = response["document"]
        return document

    def search(self, question: str = QUESTION) -> dict[str, Any]:
        return self.request("POST", SEARCH, {"workspaceId": WORKSPACE, "question": question})

    def test_versions_and_persisted_plan_use_historical_original(self) -> None:
        first = self.publish()
        first_version = first["versions"][0]
        self.assertEqual(first_version["chunkCount"], 2)
        self.assertIsNotNone(datetime.fromisoformat(first_version["createdAt"]).tzinfo)
        self.assertEqual(self.publish(), first)

        updated_text = TEXT.replace("650", "700")
        second = self.publish(updated_text)
        source_id = first["sourceId"]
        self.assertEqual(second["sourceId"], source_id)
        self.assertEqual(second["activeVersion"], 2)

        answer = self.search()
        self.assertEqual(answer["status"], "answered")
        citation = answer["citations"][0]
        self.assertEqual(citation["version"], 2)
        self.assertEqual(updated_text[citation["start"] : citation["end"]], citation["quote"])
        self.assertIn("700 元", answer["answer"])

        self.request(
            "POST", f"{DOCUMENTS}/{source_id}/rollback", {"workspaceId": WORKSPACE, "version": 1}
        )
        self.assertIn("650 元", self.search()["answer"])
        reopened = KnowledgeStore(self.db_path)
        self.server.store = reopened
        history = self.request("GET", f"{DOCUMENTS}/{source_id}?workspaceId={WORKSPACE}&version=2")
        self.assertEqual(history["text"], updated_text)

        plan_input = {"workspaceId": WORKSPACE, "answerId": answer["answerId"]}
        first_plan = self.request("POST", PLANS, {**plan_input, "title": "核对上限"})["plan"]
        second_plan = self.request("POST", PLANS, {**plan_input, "title": "更新后的标题"})["plan"]
        self.assertEqual(first_plan["tool"], "save_note")
        self.assertEqual(second_plan["arguments"]["title"], "更新后的标题")
        self.assertEqual(first_plan["citations"], [citation])
        self.assertEqual(second_plan["citations"], first_plan["citations"])
        self.assertEqual(second_plan["arguments"]["content"], first_plan["arguments"]["content"])
        self.assertIn("700 元", second_plan["arguments"]["content"])
        self.assertIn("第 2 版", second_plan["arguments"]["content"])

        third = self.publish(TEXT.replace("650", "720"))
        self.assertEqual(third["activeVersion"], 3)
        self.assertEqual([item["version"] for item in third["versions"]], [1, 2, 3])

    def test_concurrent_retries_serialize_version_publishing(self) -> None:
        def same_document(_: int) -> dict[str, Any]:
            return self.publish()

        with ThreadPoolExecutor(6) as executor:
            first_batch = list(executor.map(same_document, range(6)))
            self.assertTrue(all(document == first_batch[0] for document in first_batch))

            def with_new_amount(amount: int) -> dict[str, Any]:
                return self.publish(TEXT.replace("650", str(amount)))

            second_batch = list(executor.map(with_new_amount, range(701, 707)))
        self.assertEqual(sorted(doc["activeVersion"] for doc in second_batch), list(range(2, 8)))
        current = self.request("GET", f"{DOCUMENTS}?workspaceId={WORKSPACE}")["documents"]
        self.assertEqual(len(current), 1)
        self.assertEqual([item["version"] for item in current[0]["versions"]], list(range(1, 8)))

    def test_slow_search_of_one_tenant_does_not_block_another_tenant(self) -> None:
        neighbor = {"tenantId": "company_b"}
        import_body: dict[str, object] = {"workspaceId": WORKSPACE, "title": TITLE, "text": TEXT}
        slow_question = "上海住宿每晚的上限是多少？"
        self.publish()
        self.request("POST", DOCUMENTS, import_body, context=neighbor, expected=201)
        scanning, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def scan(question: str, chunks: Sequence[Chunk]) -> RetrievalOutcome:
            if question == slow_question:
                scanning.set()
                release.wait(10)
            return retrieve_with_diagnostics(question, chunks)

        with patch("store.retrieve_with_diagnostics", scan), ThreadPoolExecutor(1) as executor:
            slow = executor.submit(self.server.store.search, SLOW_SCOPE, slow_question)
            try:
                self.assertTrue(scanning.wait(3))
                # request 的 3 秒超时短于 SQLite 等写锁的 5 秒，检索占着写锁时这里会超时。
                search_body: dict[str, object] = {"workspaceId": WORKSPACE, "question": QUESTION}
                answer = self.request("POST", SEARCH, search_body, context=neighbor)
                self.assertEqual(answer["status"], "answered")
                updated = {**import_body, "text": TEXT.replace("650", "700")}
                self.request("POST", DOCUMENTS, updated, context=neighbor, expected=201)
                self.assertFalse(slow.done())
            finally:
                release.set()
            self.assertEqual(slow.result(5)["status"], "answered")

    def test_answer_is_recomputed_when_the_cited_version_changes_during_the_scan(self) -> None:
        self.publish()
        amounts = iter(range(701, 800))

        def publish_during(scans: int) -> Any:
            remaining = iter(range(scans))

            def scan(question: str, chunks: Sequence[Chunk]) -> RetrievalOutcome:
                outcome = retrieve_with_diagnostics(question, chunks)
                if next(remaining, None) is not None:
                    self.publish(TEXT.replace("650", str(next(amounts))))
                return outcome

            return patch("store.retrieve_with_diagnostics", scan)

        with publish_during(1):
            answer = self.search()
        self.assertIn("701 元", answer["answer"])
        self.assertEqual(answer["citations"][0]["version"], 2)

        with publish_during(MAX_SEARCH_ATTEMPTS):
            failure = self.request(
                "POST", SEARCH, {"workspaceId": WORKSPACE, "question": QUESTION}, expected=503
            )
        self.assertTrue(failure["error"]["retryable"])
        with closing(sqlite3.connect(self.db_path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM answers").fetchone(), (1,))

    def test_mid_ingestion_sqlite_failure_keeps_current_version(self) -> None:
        first = self.publish()
        with closing(sqlite3.connect(self.db_path)) as db:
            db.executescript("""
                CREATE TRIGGER fail_second_chunk BEFORE INSERT ON chunks
                WHEN NEW.version = 2 AND NEW.start > 0
                BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;
            """)
        updated = TEXT.replace("650", "700")
        with self.assertLogs("server", level="ERROR"):
            failure = self.request(
                "POST",
                DOCUMENTS,
                {"workspaceId": WORKSPACE, "title": TITLE, "text": updated},
                expected=500,
            )
        self.assertEqual(failure["error"]["code"], "internal_error")
        listing = self.request("GET", f"{DOCUMENTS}?workspaceId={WORKSPACE}")
        self.assertEqual(listing["documents"], [first])
        self.assertIn("650 元", self.search()["answer"])
        self.request(
            "GET",
            f"{DOCUMENTS}/{first['sourceId']}?workspaceId={WORKSPACE}&version=2",
            expected=404,
        )
        with closing(sqlite3.connect(self.db_path)) as db:
            db.execute("DROP TRIGGER fail_second_chunk")
            db.commit()
        self.assertEqual(self.publish(updated)["activeVersion"], 2)

    def test_response_capacity_rejects_new_version_before_commit(self) -> None:
        path = f"{DOCUMENTS}?workspaceId={WORKSPACE}"
        first = self.publish()
        capacity = len(
            json.dumps(
                {"documents": [first], "canWrite": False}, ensure_ascii=False, separators=(",", ":")
            ).encode()
        )
        updated = TEXT.replace("650", "700")
        with patch("store.MAX_KNOWLEDGE_RESPONSE_BYTES", capacity):
            self.assertEqual(self.publish(), first)
            failure = self.request(
                "POST",
                DOCUMENTS,
                {"workspaceId": WORKSPACE, "title": TITLE, "text": updated},
                expected=422,
            )
            self.assertEqual(failure["error"]["code"], "invalid_request")
            self.assertEqual(self.request("GET", path)["documents"], [first])
            self.assertIn("650 元", self.search()["answer"])
        self.assertEqual(self.publish(updated)["activeVersion"], 2)

    def test_scope_and_trusted_headers(self) -> None:
        self.assertEqual(self.request("GET", "/healthz", auth=False), {"ok": True})
        document = self.publish()
        answer_id = self.search()["answerId"]
        path = f"{DOCUMENTS}?workspaceId={WORKSPACE}"
        self.request("GET", path, auth=False, expected=401)
        self.request(
            "GET", path, auth=False, extra_headers=[("x-knowledge-token", "wrong")], expected=401
        )
        self.request("GET", path, extra_headers=[("x-knowledge-token", self.token)], expected=401)
        self.request("GET", path, context={"subjectId": ""}, expected=401)
        self.request("GET", path, context={"scopes": ["runs:write"]}, expected=403)
        response = self.request("GET", path, context={"scopes": ["runs:read"]})
        self.assertFalse(response["canWrite"])
        self.request(
            "POST",
            DOCUMENTS,
            {"workspaceId": WORKSPACE, "title": TITLE, "text": TEXT},
            context={"scopes": ["runs:read"]},
            expected=403,
        )
        scope_variants = [
            ("workspace_b", {}),
            (WORKSPACE, {"tenantId": "company_b"}),
            (WORKSPACE, {"subjectId": "employee_b"}),
        ]
        for workspace, context in scope_variants:
            with self.subTest(workspace=workspace, context=context):
                listing = self.request(
                    "GET", f"{DOCUMENTS}?workspaceId={workspace}", context=context
                )
                self.assertEqual(listing["documents"], [])
                self.request(
                    "GET",
                    f"{DOCUMENTS}/{document['sourceId']}?workspaceId={workspace}&version=1",
                    context=context,
                    expected=404,
                )
                self.request(
                    "POST",
                    f"{DOCUMENTS}/{document['sourceId']}/rollback",
                    {"workspaceId": workspace, "version": 1},
                    context=context,
                    expected=404,
                )
                refused = self.request(
                    "POST",
                    SEARCH,
                    {"workspaceId": workspace, "question": QUESTION},
                    context=context,
                )
                self.assertEqual(
                    (refused["status"], refused["citations"], refused["answerId"]),
                    ("refused", [], None),
                )
                self.request(
                    "POST",
                    PLANS,
                    {"workspaceId": workspace, "answerId": answer_id, "title": "越权"},
                    context=context,
                    expected=404,
                )

    def test_reject_fabricated_plans_and_invalid_http_inputs(self) -> None:
        document = self.publish()
        refused = self.search("深圳租车每天限额是多少？")
        self.assertEqual(refused["status"], "refused")
        self.assertIsNone(refused["answerId"])
        self.assertEqual(refused["citations"], [])

        plan_input = {
            "workspaceId": WORKSPACE,
            "answerId": self.search()["answerId"],
            "title": "笔记",
        }
        self.request("POST", PLANS, {**plan_input, "answerId": "fabricated"}, expected=404)
        for field, bogus in [("citations", []), ("content", "伪造正文"), ("tool", "calculator")]:
            self.request("POST", PLANS, {**plan_input, field: bogus}, expected=400)
        self.request("POST", PLANS, {**plan_input, "title": "🙂" * 81}, expected=400)
        invalid_title = json.dumps({**plan_input, "title": "\ud800"}).encode()
        self.request("POST", PLANS, invalid_title, expected=400)
        self.request("POST", SEARCH, b'{"question":"A","question":"B"}', expected=400)
        self.request("POST", DOCUMENTS, b"x" * (MAX_BODY_BYTES + 1), expected=413)
        self.request(
            "POST",
            DOCUMENTS,
            {"workspaceId": WORKSPACE, "title": TITLE, "text": "🙂" * 8001},
            expected=400,
        )
        self.request(
            "GET", f"{DOCUMENTS}/{document['sourceId']}?workspaceId={WORKSPACE}", expected=400
        )
        self.request(
            "POST",
            f"{DOCUMENTS}/{document['sourceId']}/rollback",
            {"workspaceId": WORKSPACE, "version": "1"},
            expected=400,
        )
        self.request(
            "POST",
            f"{DOCUMENTS}/{document['sourceId']}/rollback",
            {"workspaceId": WORKSPACE, "version": True},
            expected=400,
        )

    def test_superseded_or_discussion_only_policy_cannot_produce_a_plan(self) -> None:
        for notice in ("该标准已被新办法替代。", "以上金额仅供讨论，正式标准另行通知。"):
            with self.subTest(notice=notice):
                self.publish(f"上海住宿每晚上限为 650 元。\n\n{notice}")
                answer = self.search()
                self.assertEqual(
                    (answer["status"], answer["citations"], answer["answerId"]),
                    ("refused", [], None),
                )
                self.request(
                    "POST",
                    PLANS,
                    {"workspaceId": WORKSPACE, "answerId": answer["answerId"], "title": "核对"},
                    expected=400,
                )

    def test_plan_validates_exact_tool_arguments_and_agent_input_budget(self) -> None:
        document = self.publish(title="🙂" * 80)
        answer = self.search()
        self.assertEqual(answer["citations"][0]["sourceId"], document["sourceId"])
        preview = self.request(
            "POST",
            PLANS,
            {"workspaceId": WORKSPACE, "answerId": answer["answerId"], "title": "📝" * 80},
        )["plan"]
        arguments = preview["arguments"]
        validate_note_arguments(arguments)
        self.assertEqual(len(arguments["title"]), 80)
        self.assertLess(len(arguments["content"]), 1000)
        payload = (
            base64.urlsafe_b64encode(
                json.dumps(preview, ensure_ascii=False, separators=(",", ":")).encode()
            )
            .decode()
            .rstrip("=")
        )
        self.assertLessEqual(len(SCENARIO_PREFIX + payload), MAX_AGENT_INPUT)
        invalid_arguments: list[dict[str, object]] = [
            {"title": "", "content": "正文"},
            {"title": "笔记", "content": "字" * 2001},
            {"title": "笔记", "content": "正文", "other": True},
        ]
        for bad in invalid_arguments:
            with self.assertRaises(KnowledgeError):
                validate_note_arguments(bad)


class ChunkRangesTest(unittest.TestCase):
    def test_original_character_ranges_are_bounded_and_preserve_nonspace_text(self) -> None:
        text = f"  🙂前言\r\n \r\n{'字' * 238}。{'词' * 412}  "
        chunks = list(chunk_ranges(text))
        self.assertGreater(len(chunks), 2)
        self.assertEqual(text[chunks[0][0] : chunks[0][1]], "🙂前言")
        self.assertTrue(all(0 <= start < end <= len(text) for start, end in chunks))
        self.assertTrue(all(end - start <= MAX_CHUNK_LENGTH for start, end in chunks))
        self.assertEqual("".join(text[start:end] for start, end in chunks), "".join(text.split()))
