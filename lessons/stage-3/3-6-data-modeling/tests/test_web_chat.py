import json
import re
from collections.abc import Mapping
from dataclasses import make_dataclass
from datetime import UTC, datetime, timedelta, timezone
from functools import partial
from types import ModuleType
from typing import Any
from uuid import UUID, uuid4

from lesson_kit import assert_equal, call_within, explain


def parse(chat_models: ModuleType, body: object) -> Any:
    raw = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
    result = call_within(lambda: chat_models.parse_chat_request(raw), seconds=2)
    if result is None:
        raise AssertionError(
            explain(
                f"parse_chat_request 没有返回值，是不是有分支忘了 return。请求体：{shown(body)}",
                expected="ChatRequest 对象，或一列错误说明",
                actual="None",
            )
        )
    return result


def shown(body: object) -> str:
    text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
    return text if len(text) <= 300 else f"{text[:300]}…（共 {len(text)} 个字符）"


def has_path(line: str, path: str) -> bool:
    """整段路径出现在这一行里：messages 不能被 messages.0.role 冒充。"""
    return re.search(rf"(?<![\w.]){re.escape(path)}(?!\w|\.\w)", line) is not None


def tool_call(**changes: object) -> dict[str, object]:
    return {"id": f"call_{uuid4().hex[:4]}", "name": "weather", "arguments": "{}", **changes}


def check_accepted(chat_models: ModuleType) -> None:
    session_id = uuid4()
    question = f"查天气 {uuid4().hex[:6]}"
    call = tool_call(arguments='{"city":"杭州"}')
    body = {
        "sessionId": str(session_id),
        "maxSteps": 3,
        "messages": [
            {"role": "user", "content": question},
            {"role": "assistant", "content": "", "toolCalls": [call]},
        ],
    }
    request = parse(chat_models, body)
    if isinstance(request, (list, tuple, str)):
        raise AssertionError(
            explain(
                f"请求体合法：{shown(body)}",
                expected="返回 ChatRequest 对象",
                actual=f"返回了错误说明 {request!r}",
            )
        )
    note = f"合法的请求体要变成对象，代码里用下划线命名的属性读取。请求体是 {shown(body)}"
    assert_equal(
        f"{note}。session_id 是 UUID 对象，不是字符串",
        expected=session_id,
        actual=getattr(request, "session_id", "没有这个属性"),
    )
    assert_equal(note, expected=3, actual=getattr(request, "max_steps", "没有这个属性"))
    messages = getattr(request, "messages", [])
    assert_equal(
        f"{note}。消息列表里的每一条也要是对象",
        expected=[("user", question), ("assistant", "")],
        actual=[(getattr(m, "role", m), getattr(m, "content", m)) for m in messages],
    )
    assert_equal(
        f"{note}。工具调用嵌在消息里，也要是对象；没有传 toolCalls 时是空列表",
        expected=[[], [(call["id"], "weather", '{"city":"杭州"}')]],
        actual=[
            [
                tuple(getattr(c, key, f"没有 {key}") for key in ("id", "name", "arguments"))
                for c in getattr(m, "tool_calls", ["没有 tool_calls"])
            ]
            for m in messages
        ],
    )

    minimal = parse(chat_models, {"messages": [{"role": "user", "content": "你好"}]})
    assert_equal(
        "只传了 messages 时，会话编号是 None（新会话），最多 8 步",
        expected=(None, 8),
        actual=(getattr(minimal, "session_id", minimal), getattr(minimal, "max_steps", minimal)),
    )


# 请求体、应当指出的路径、没有问题也就不该出现的路径
BROKEN: list[tuple[object, set[str], set[str]]] = [
    (
        {
            "maxSteps": "3",
            "debug": True,
            "messages": [
                {
                    "role": "assistant",
                    "content": "",
                    "toolCalls": [tool_call(), {"id": "call_2", "arguments": "{}"}],
                },
                {"role": "tool", "content": "晴"},
            ],
        },
        {"maxSteps", "debug", "messages.0.toolCalls.1.name", "messages.1.role"},
        {"messages.0.toolCalls.0.name", "messages.1.content", "sessionId"},
    ),
    (
        {"sessionId": "s1", "maxSteps": 21, "messages": []},
        {"sessionId", "maxSteps", "messages"},
        {"debug"},
    ),
    (
        {
            "messages": [
                {"role": "user", "content": "你好", "color": "red"},
                {"role": "user", "content": 42},
                {"role": "user", "content": "长" * 8001},
                {"role": "assistant", "content": "", "toolCalls": [tool_call(name="")]},
            ]
        },
        {
            "messages.0.color",
            "messages.1.content",
            "messages.2.content",
            "messages.3.toolCalls.0.name",
        },
        {"messages.0.content", "messages.3.content", "maxSteps"},
    ),
    (
        {
            "maxSteps": 0,
            "messages": [
                {
                    "role": "assistant",
                    "content": "",
                    "toolCalls": [
                        tool_call(color="red"),
                        tool_call(arguments={"city": "杭州"}),
                        {"id": "call_3", "name": "weather"},
                        tool_call(id=7),
                    ],
                }
            ],
        },
        {
            "maxSteps",
            "messages.0.toolCalls.0.color",
            "messages.0.toolCalls.1.arguments",
            "messages.0.toolCalls.2.arguments",
            "messages.0.toolCalls.3.id",
        },
        {"messages.0.toolCalls.0.name", "messages.0.toolCalls.3.name", "sessionId"},
    ),
    ({}, {"messages"}, {"maxSteps"}),
]


def check_rejected(chat_models: ModuleType) -> None:
    def error_lines(body: object) -> list[str]:
        result = parse(chat_models, body)
        if (
            isinstance(result, (list, tuple))
            and result
            and all(isinstance(line, str) and line.strip() for line in result)
        ):
            return list(result)
        raise AssertionError(
            explain(
                f"请求体不合法：{shown(body)}",
                expected="返回一个字符串列表，每处错误一条",
                actual=f"{result!r:.300}",
            )
        )

    for body, paths, clean in BROKEN:
        lines = error_lines(body)
        note = f"请求体有 {len(paths)} 处错误：{shown(body)}"
        assert_equal(
            f"{note}。每处都要写出完整路径，下标从 0 开始，字段用前端发来的名字",
            expected=sorted(paths),
            actual=sorted(p for p in paths if any(has_path(line, p) for line in lines)) or lines,
        )
        assert_equal(
            f"{note}。每处错误单独一条，不要把几处挤在一个字符串里",
            expected=[],
            actual=[line for line in lines if sum(has_path(line, p) for p in paths) > 1],
        )
        assert_equal(
            f"{note}。没有问题的位置不要出现",
            expected=[],
            actual=[line for line in lines if any(has_path(line, p) for p in clean)],
        )
    for raw in ('{"messages":', "[]", "null"):
        error_lines(raw)


def test_request(chat_models: ModuleType) -> None:
    """聊天请求体收 camelCase 字段，出错时给出每一处的完整路径"""
    check_accepted(chat_models)
    check_rejected(chat_models)


def test_response(chat_models: ModuleType, records: ModuleType) -> None:
    """会话响应体是能直接转成 JSON 的 camelCase 数据，不带内部字段"""
    created = datetime.now(UTC).replace(microsecond=0) - timedelta(days=3)
    shanghai = timezone(timedelta(hours=8))
    status = records.SessionStatus
    # 表里后来新加的一列：响应里没有声明过它，不能跟着发出去
    column = f"phone_{uuid4().int % 10000}"
    wider_row = make_dataclass(
        "SessionRow",
        [(column, str)],
        bases=(records.SessionRow,),
        frozen=True,
        slots=True,
        kw_only=True,
    )
    rows = [
        records.SessionRow(
            id=uuid4(),
            owner_id=f"user_{uuid4().hex[:6]}",
            title=f"周报 {uuid4().hex[:4]}",
            status=status.ACTIVE,
            created_at=created,
        ),
        records.SessionRow(
            id=uuid4(),
            owner_id=f"user_{uuid4().hex[:6]}",
            title="旧会话",
            status=status.ARCHIVED,
            created_at=created.astimezone(shanghai),
            archived_at=created + timedelta(hours=1),
        ),
        wider_row(
            id=uuid4(),
            owner_id=f"user_{uuid4().hex[:6]}",
            title="新表里的会话",
            status=status.ACTIVE,
            created_at=created,
            **{column: "13800000000"},
        ),
    ]
    for row in rows:
        body = call_within(partial(chat_models.session_body, row), seconds=2)
        if not isinstance(body, Mapping):
            raise AssertionError(
                explain(
                    "session_body 要返回字典" + ("，是不是忘了 return" if body is None else ""),
                    expected="dict",
                    actual=f"{body!r:.200}",
                )
            )
        try:
            data = json.loads(json.dumps(body))
        except TypeError as error:
            raise AssertionError(
                explain(
                    "session_body 的结果要能直接交给 json.dumps",
                    expected="UUID、枚举和时间都已经转成字符串",
                    actual=f"{body!r}，json.dumps 报 TypeError：{error}",
                )
            ) from None
        check_body(row, data)


def check_body(row: Any, data: dict[str, Any]) -> None:
    names = {"id", "title", "status", "createdAt"}
    if row.archived_at is not None:
        names.add("archivedAt")
    if "13800000000" in json.dumps(data):
        raise AssertionError(
            explain(
                "判题给这一行多加了一列手机号，模拟表里后来新增的字段。没声明过的字段不能发出去，"
                "只删掉已知的 owner_id 挡不住它",
                expected=f"只有 {sorted(names)}",
                actual=f"还有 {sorted(set(data) - names)}",
            )
        )
    assert_equal(
        "响应只含约定的 camelCase 字段；没有归档时间时不带 archivedAt",
        expected=sorted(names),
        actual=sorted(data),
    )
    assert_equal(
        "字段的值要和这一行数据一致，状态用枚举的值",
        expected=(row.id, row.title, row.status.value),
        actual=(to_uuid(data["id"]), data["title"], data["status"]),
    )
    for name, expected in (("createdAt", row.created_at), ("archivedAt", row.archived_at)):
        if name in names:
            assert_equal(
                f"{name} 是 ISO 8601 字符串，带时区，和原来是同一时刻",
                expected=expected.astimezone(UTC),
                actual=to_time(data[name]),
            )


def to_uuid(value: object) -> object:
    try:
        return UUID(str(value))
    except ValueError:
        return value


def to_time(value: object) -> object:
    try:
        moment = datetime.fromisoformat(str(value))
    except ValueError:
        return value
    return moment.astimezone(UTC) if moment.tzinfo else f"{value}（没有时区）"
