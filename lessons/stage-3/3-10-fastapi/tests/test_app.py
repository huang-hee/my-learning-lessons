import asyncio
import base64
import json
import logging
import traceback
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from threading import Event
from types import ModuleType
from uuid import UUID

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient, Response
from lesson_kit import assert_equal, await_within, explain
from pytest import LogCaptureFixture, MonkeyPatch

ALICE = {"Authorization": "Bearer alice-key"}
BOB = {"Authorization": "Bearer bob-key"}
KEYS = {"alice-key": "alice", "bob-key": "bob"}
STAMP = datetime(2026, 1, 2, 3, 4, 5, 678901, tzinfo=UTC)
BASE = "/api/sessions"


def make_app(api: ModuleType, *, now: Callable[[], datetime] = lambda: STAMP) -> FastAPI:
    ids = iter(("ses_a", "ses_b", "ses_c"))
    app: FastAPI = api.create_app(api_keys=KEYS, now=now, new_id=ids.__next__)
    return app


@asynccontextmanager
async def client_of(
    app: FastAPI, headers: dict[str, str] | None = None
) -> AsyncIterator[AsyncClient]:
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://lesson",
            headers=headers,
        ) as client,
    ):
        yield client


def expect_error(
    response: Response,
    status: int,
    code: str,
    *,
    fields: list[str] | None = None,
    note: str | None = None,
) -> None:
    if note is None:
        note = f"{response.request.method} {response.request.url.path} 出错时的响应"
    assert_equal(note, expected=status, actual=response.status_code)
    try:
        actual = response.json()
    except ValueError:
        raise AssertionError(
            explain(note, expected="统一 JSON 错误体", actual=response.text)
        ) from None
    if not isinstance(actual, dict) or not isinstance(actual.get("error"), dict):
        raise AssertionError(explain(note, expected={"error": {"code": code}}, actual=actual))
    error = actual["error"]
    assert_equal(note, expected={"error"}, actual=set(actual))
    expected_keys = {"code", "message"} if fields is None else {"code", "message", "details"}
    assert_equal(note, expected=expected_keys, actual=set(error))
    assert_equal(note, expected=code, actual=error.get("code"))
    if not isinstance(error["message"], str) or not error["message"].strip():
        raise AssertionError(explain(note, expected="非空错误消息", actual=error["message"]))
    if fields is not None:
        details = error.get("details")
        if not isinstance(details, dict) or not isinstance(details.get("fields"), list):
            raise AssertionError(explain(note, expected={"fields": fields}, actual=details))
        assert_equal(note, expected=sorted(fields), actual=sorted(details["fields"]))


async def make_session(client: AsyncClient, title: str) -> dict[str, object]:
    response = await await_within(client.post(BASE, json={"title": title}), seconds=3)
    assert_equal("提交合法标题时，创建接口应返回 201", expected=201, actual=response.status_code)
    body: dict[str, object] = response.json()
    return body


async def test_resource(api: ModuleType) -> None:
    """应用在启动时打开注入的仓储，关闭时释放，各实例互不影响"""
    events: list[str] = []

    @asynccontextmanager
    async def open_repository() -> AsyncIterator[object]:
        events.append("打开")
        try:
            async with api.open_memory_repository() as repository:
                yield repository
        finally:
            events.append("关闭")

    one = api.create_app(api_keys=KEYS, open_repository=open_repository)
    two = api.create_app(api_keys=KEYS, open_repository=open_repository)
    assert_equal("调用工厂后、启动前", expected=[], actual=events)
    async with client_of(one, ALICE) as first:
        assert_equal("第一个应用启动后", expected=["打开"], actual=events)
        await make_session(first, "只存在于第一个应用")
        async with client_of(two, ALICE) as second:
            response = await await_within(second.get(BASE), seconds=3)
            assert_equal("第二个应用列表", expected=200, actual=response.status_code)
            assert_equal(
                "第二个应用没有第一个应用的数据",
                expected={"sessions": [], "next_cursor": None},
                actual=response.json(),
            )
        assert_equal("第二个应用结束后", expected=["打开", "打开", "关闭"], actual=events)
    assert_equal("两个应用都结束后", expected=["打开", "打开", "关闭", "关闭"], actual=events)


def expect_session(operation: str, body: object, *, expected: dict[str, str]) -> None:
    if not isinstance(body, dict):
        raise AssertionError(explain(operation, expected="含 session 的 JSON 对象", actual=body))
    assert_equal(f"{operation}的响应顶层字段", expected={"session"}, actual=set(body))
    actual = body["session"]
    if not isinstance(actual, dict):
        raise AssertionError(explain(operation, expected="session 是 JSON 对象", actual=actual))
    assert_equal(f"{operation}只返回公开会话字段", expected=set(expected), actual=set(actual))
    for field, value in expected.items():
        assert_equal(f"{operation}返回的 {field}", expected=value, actual=actual[field])


async def test_crud_page(api: ModuleType) -> None:
    """会话可创建、查询、改名和按游标翻页，响应只含公开字段"""
    time = "2026-01-02T03:04:05.678Z"

    def session(session_id: str, title: str, updated_at: str = time) -> dict[str, str]:
        return dict(id=session_id, title=title, created_at=time, updated_at=updated_at)

    async with client_of(make_app(api), ALICE) as client:
        first = session("ses_a", "🪐" * 60)
        created = await make_session(client, f"  {first['title']} ")
        expect_session("创建会话", created, expected=first)
        await make_session(client, "待改名")
        changed = await await_within(
            client.patch(f"{BASE}/ses_b", json={"title": " 第二条 "}), seconds=3
        )
        second = session("ses_b", "第二条")
        assert_equal("提交合法的改名请求", expected=200, actual=changed.status_code)
        expect_session("改名", changed.json(), expected=second)

        detail = await await_within(client.get(f"{BASE}/ses_b"), seconds=3)
        assert_equal("改名后查询会话", expected=200, actual=detail.status_code)
        expect_session("改名后查询", detail.json(), expected=second)

        page = await await_within(client.get(BASE, params={"limit": 1}), seconds=3)
        encoded = (
            base64.urlsafe_b64encode(
                json.dumps({"u": time, "i": "ses_b"}, separators=(",", ":")).encode()
            )
            .decode()
            .rstrip("=")
        )
        assert_equal(
            "时间相同时按编号倒序，游标取本页最后一条",
            expected=(200, {"sessions": [second], "next_cursor": encoded}),
            actual=(page.status_code, page.json()),
        )
        tail = await await_within(
            client.get(BASE, params={"limit": 1, "before": encoded}), seconds=3
        )
        assert_equal(
            "只返回严格排在游标之后的数据，最后一页不给游标",
            expected=(200, {"sessions": [first], "next_cursor": None}),
            actual=(tail.status_code, tail.json()),
        )

    clock = STAMP
    async with client_of(make_app(api, now=lambda: clock), ALICE) as client:
        await make_session(client, "当天创建")
        clock = STAMP + timedelta(days=1)
        updated = session("ses_a", "次日改名", updated_at="2026-01-03T03:04:05.678Z")
        path = f"{BASE}/ses_a"
        changed = await await_within(
            client.patch(path, json={"title": updated["title"]}), seconds=3
        )
        assert_equal("提交次日的改名请求", expected=200, actual=changed.status_code)
        expect_session("次日改名", changed.json(), expected=updated)

        detail = await await_within(client.get(path), seconds=3)
        assert_equal("次日改名后查询会话", expected=200, actual=detail.status_code)
        expect_session("次日改名后查询", detail.json(), expected=updated)


async def test_auth(api: ModuleType) -> None:
    """受保护接口先校验 Bearer 密钥，失败返回 401 和认证响应头"""
    async with client_of(make_app(api)) as client:
        for token in (None, "Basic alice-key", "Bearer", "Bearer alice-key more", "Bearer wrong"):
            headers = {} if token is None else {"Authorization": token}
            response = await await_within(
                client.post(
                    BASE, content=b"{", headers={"Content-Type": "application/json", **headers}
                ),
                seconds=3,
            )
            credential = "缺少密钥" if token is None else "密钥或认证头不合法"
            expect_error(
                response,
                401,
                "unauthorized",
                note=f"POST {credential}且 JSON 损坏，应在读取请求体前拒绝请求",
            )
            assert_equal(
                "缺少或错误的 Bearer 密钥应回传 WWW-Authenticate",
                expected="Bearer",
                actual=response.headers.get("www-authenticate"),
            )
        for path in ("/api", "/api/unknown"):
            unknown = await await_within(client.get(path), seconds=3)
            expect_error(unknown, 401, "unauthorized")
        good = await await_within(
            client.get(BASE, headers={"Authorization": "bEaReR  alice-key"}), seconds=3
        )
        assert_equal(
            "认证方案名大小写不限，方案与密钥可用多个空格隔开",
            expected=200,
            actual=good.status_code,
        )
        public = await await_within(client.get("/healthz"), seconds=3)
        assert_equal(
            "健康检查无需密钥",
            expected=(200, {"ok": True}),
            actual=(public.status_code, public.json()),
        )


async def test_owner(api: ModuleType) -> None:
    """列表只含自己的会话，查询或修改他人会话返回相同的 404"""
    async with client_of(make_app(api), ALICE) as client:
        await make_session(client, "私有会话")
        own = await await_within(client.get(f"{BASE}/ses_a"), seconds=3)
        assert_equal("会话所属用户应能查询", expected=200, actual=own.status_code)
        missing = await await_within(client.get(f"{BASE}/ses_missing", headers=BOB), seconds=3)
        expect_error(missing, 404, "not_found")
        read = await await_within(client.get(f"{BASE}/ses_a", headers=BOB), seconds=3)
        rename = await await_within(
            client.patch(f"{BASE}/ses_a", headers=BOB, json={"title": "无权修改"}), seconds=3
        )
        for response, operation in ((read, "查询"), (rename, "改名")):
            expect_error(response, 404, "not_found", note=f"{operation}他人会话时应检查归属")
            assert_equal(
                "会话不存在和属于他人的响应一致", expected=missing.json(), actual=response.json()
            )
        unchanged = await await_within(client.get(f"{BASE}/ses_a"), seconds=3)
        assert_equal("拒绝他人改名后标题不变", expected=own.json(), actual=unchanged.json())
        listed = await await_within(client.get(BASE, headers=BOB), seconds=3)
        assert_equal(
            "列表不应包含他人会话",
            expected={"sessions": [], "next_cursor": None},
            actual=listed.json(),
        )


async def test_request_id(api: ModuleType) -> None:
    """每个响应回传合法的请求编号或生成新编号"""
    async with client_of(make_app(api), ALICE) as client:
        for path, headers, status in (
            ("/healthz", {}, 200),
            ("/api/sessions", {"Authorization": "Bearer bad"}, 401),
        ):
            result = await await_within(
                client.get(path, headers={"x-request-id": "Trace_1.2-3", **headers}), seconds=3
            )
            assert_equal(
                "检查请求编号前确认走到了对应响应分支", expected=status, actual=result.status_code
            )
            assert_equal(
                "合法请求编号应原样回传",
                expected="Trace_1.2-3",
                actual=result.headers.get("x-request-id"),
            )
        longest = "a" * 128
        result = await await_within(
            client.get("/healthz", headers={"x-request-id": longest}), seconds=3
        )
        assert_equal(
            "合法请求编号最长为 128 字符",
            expected=longest,
            actual=result.headers.get("x-request-id"),
        )

        invalid_headers: list[tuple[str, list[tuple[str, str]]]] = [
            ("缺少请求编号头", []),
            ("请求编号带空格", [("x-request-id", "invalid id")]),
            ("请求编号带不允许的标点", [("x-request-id", "not/valid")]),
            ("请求编号超过 128 字符", [("x-request-id", "a" * 129)]),
            (
                "同一请求发送两个请求编号头",
                [("x-request-id", "Trace_1"), ("x-request-id", "Trace_2")],
            ),
        ]
        ids = set()
        for label, header_list in invalid_headers:
            result = await await_within(client.get("/healthz", headers=header_list), seconds=3)
            actual = result.headers.get("x-request-id", "")
            try:
                UUID(actual)
            except ValueError:
                raise AssertionError(
                    explain(f"{label}时应生成新编号", expected="UUID", actual=actual)
                ) from None
            ids.add(actual)
        assert_equal("每次生成的编号各不相同", expected=len(invalid_headers), actual=len(ids))


async def test_invalid(api: ModuleType) -> None:
    """请求体或查询参数不合法时返回 400 及错误字段"""
    async with client_of(make_app(api), ALICE) as client:
        await make_session(client, "原来的标题")
        for body, field, label in (
            ({}, "title", "缺少标题"),
            ({"title": True}, "title", "标题为布尔值"),
            ({"title": "   "}, "title", "标题去掉空白后为空"),
            ({"title": "会" * 61}, "title", "标题超过 60 个字符"),
            ({"title": "草稿", "owner_id": "bob"}, "owner_id", "含模型未声明的 owner_id"),
            ([], "body", "请求体为数组"),
        ):
            response = await await_within(client.post(BASE, json=body), seconds=3)
            expect_error(
                response, 400, "invalid_request", fields=[field], note=f"创建会话时{label}"
            )
        malformed = await await_within(
            client.post(BASE, content=b'{"title"', headers={"Content-Type": "application/json"}),
            seconds=3,
        )
        expect_error(
            malformed, 400, "invalid_request", fields=["body"], note="创建会话时 JSON 损坏"
        )

        path = f"{BASE}/ses_a"
        response = await await_within(
            client.patch(path, json={"title": "新标题", "tag": "草稿"}), seconds=3
        )
        expect_error(
            response, 400, "invalid_request", fields=["tag"], note="改名请求带模型未声明的 tag"
        )
        detail = await await_within(client.get(path), seconds=3)
        assert_equal("改名失败后仍可查询原会话", expected=200, actual=detail.status_code)
        assert_equal(
            "拒绝非法改名后标题保持原样",
            expected="原来的标题",
            actual=detail.json()["session"]["title"],
        )

        for query, field in (
            ({"limit": "0"}, "limit"),
            ({"limit": "101"}, "limit"),
            ({"limit": "1.5"}, "limit"),
            ({"before": ""}, "before"),
            ({"before": "broken!"}, "before"),
        ):
            response = await await_within(client.get(BASE, params=query), seconds=3)
            expect_error(
                response,
                400,
                "invalid_request",
                fields=[field],
                note=f"列表请求的 {field} 参数值不合法（{query[field]!r}）",
            )


async def test_not_found_routes(api: ModuleType) -> None:
    """路径不存在或请求方法未注册时返回统一的 404"""
    async with client_of(make_app(api), ALICE) as client:
        for method, path in (("GET", "/api/unknown"), ("DELETE", BASE), ("GET", "/unknown")):
            result = await await_within(
                client.request(method, path, headers={"x-request-id": "missing-route"}), seconds=3
            )
            expect_error(result, 404, "not_found")
            assert_equal(
                "路由错误也回传请求编号",
                expected="missing-route",
                actual=result.headers.get("x-request-id"),
            )


async def test_internal(api: ModuleType, caplog: LogCaptureFixture) -> None:
    """未预期的错误返回无内部细节的 500，并把请求编号和异常栈写入日志"""
    original = RuntimeError("private-storage-detail")
    request_id = "request-broken"

    class Broken:
        async def list_by_owner(
            self, owner_id: str, *, limit: int, before: str | None = None
        ) -> list[object]:
            raise original

    @asynccontextmanager
    async def open_repository() -> AsyncIterator[object]:
        yield Broken()

    app = api.create_app(api_keys=KEYS, open_repository=open_repository)
    async with client_of(app, ALICE) as client:
        with caplog.at_level(logging.ERROR):
            response = await await_within(
                client.get(BASE, headers={"x-request-id": request_id}), seconds=3
            )
        expect_error(response, 500, "internal_error")
        assert_equal(
            "响应体不能暴露异常内容",
            expected=False,
            actual="private-storage-detail" in response.text,
        )
        assert_equal(
            "500 也回传请求编号",
            expected=request_id,
            actual=response.headers.get("x-request-id"),
        )
        matching = [
            record
            for record in caplog.records
            if request_id in record.getMessage() or record.__dict__.get("request_id") == request_id
        ]
        assert_equal("服务端错误日志关联请求编号", expected=True, actual=bool(matching))
        origin = traceback.extract_tb(original.__traceback__)[-1:]
        rendered_frame = "".join(traceback.format_list(origin)).strip()
        rendered_error = "".join(traceback.format_exception_only(original)).strip()
        for record in matching:
            exc_info = record.exc_info
            if exc_info is not None and exc_info[1] is original and exc_info[2] is not None:
                return
            message = record.getMessage()
            if rendered_frame and rendered_frame in message and rendered_error in message:
                return
        raise AssertionError(
            explain(
                "检查带请求编号的错误日志",
                expected="包含仓储原始异常和抛出位置",
                actual="有请求编号，缺少原始异常或调用栈",
            )
        )


async def test_blocking_route(api: ModuleType, monkeypatch: MonkeyPatch) -> None:
    """阻塞的同步读取不会挡住同时到达的健康检查"""
    from lesson_kit import import_target

    routes = import_target("web.routes")
    entered = Event()
    release = Event()

    def blocking_status() -> dict[str, bool]:
        entered.set()
        return {"ok": release.wait(2.5)}

    monkeypatch.setattr(routes, "blocking_status", blocking_status)
    async with client_of(make_app(api), ALICE) as client:
        slow = asyncio.create_task(client.get("/api/probe"))
        try:
            started = await await_within(asyncio.to_thread(entered.wait, 3.5), seconds=4)
            assert_equal("探测接口调用了同步设备", expected=True, actual=started)
            health = await await_within(client.get("/healthz"), seconds=3)
            assert_equal("同步设备等待期间可读取健康检查", expected=200, actual=health.status_code)
        finally:
            release.set()
            response = await await_within(slow, seconds=3)
        assert_equal(
            "健康检查返回后，设备才收到继续信号",
            expected=(200, {"ok": True}),
            actual=(response.status_code, response.json()),
        )
