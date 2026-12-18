"""差旅制度服务的课堂契约，聚焦容器网络与持久数据。"""

import json
import os
import sqlite3
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

POLICIES = {
    ("travel", "expense-policy", "1"): {"nightly_limit_cny": 500},
    ("travel", "expense-policy", "2"): {"nightly_limit_cny": 650},
    ("finance", "expense-policy", "1"): {"finance_approval_over_cny": 3000},
}

DB_PATH = os.environ.get("POLICY_DB", "/data/reviews.sqlite3")


def review_count(key, increment):
    with closing(sqlite3.connect(DB_PATH)) as db, db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS reviews (
                library TEXT, document TEXT, version TEXT, count INTEGER NOT NULL,
                PRIMARY KEY (library, document, version)
            )"""
        )
        if increment:
            db.execute(
                """INSERT INTO reviews VALUES (?, ?, ?, 1)
                ON CONFLICT (library, document, version) DO UPDATE SET count = count + 1""",
                key,
            )
        row = db.execute(
            "SELECT count FROM reviews WHERE library = ? AND document = ? AND version = ?",
            key,
        ).fetchone()
    return row[0] if row else 0


class PolicyHandler(BaseHTTPRequestHandler):
    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_policy(self, increment=False):
        url = urlsplit(self.path)
        if url.path not in ("/policies", "/reviews") or (increment and url.path != "/reviews"):
            self.send_json(404, {"code": "ROUTE_NOT_FOUND"})
            return
        query = parse_qs(url.query)
        fields = [query.get(field, []) for field in ("library", "id", "version")]
        if any(len(values) != 1 for values in fields):
            self.send_json(400, {"code": "INVALID_EVIDENCE_KEY"})
            return
        key = tuple(values[0] for values in fields)
        if key not in POLICIES:
            self.send_json(404, {"code": "POLICY_NOT_FOUND"})
            return
        evidence = {"library": key[0], "id": key[1], "version": key[2]}
        if url.path == "/policies":
            self.send_json(200, {**evidence, **POLICIES[key]})
            return
        self.send_json(201 if increment else 200, {
            **evidence,
            "review_count": review_count(key, increment),
        })

    def do_GET(self):
        self.handle_policy()

    def do_POST(self):
        self.handle_policy(increment=True)


if __name__ == "__main__":
    with ThreadingHTTPServer(("0.0.0.0", 8000), PolicyHandler) as server:
        print("policy listening on 0.0.0.0:8000", flush=True)
        server.serve_forever()
