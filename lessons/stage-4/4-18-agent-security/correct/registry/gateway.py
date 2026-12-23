"""用登记表和装饰器分派，确认里存一个准备好的函数，规则写成一组小检查。"""

import functools
import html
import re
import secrets
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from office import BOARDS, Office
from pydantic import BaseModel, ConfigDict, ValidationError
from unicode_tables import EMOJI

# (?ai:…)：忽略大小写，但只认 ASCII，不然 ſ 会被当成 s
URL = re.compile(r"(?ai:https://(docs|img)\.example\.com)(:443)?(/[^\s?\\]*)?")
REGISTRY: dict[str, tuple[set[str], type[BaseModel], Callable[..., dict[str, Any]]]] = {}


@dataclass(frozen=True)
class Context:
    actor: str
    tenant: str
    run_id: str
    mode: str


@dataclass(frozen=True)
class Approval:
    context: Context
    send: Callable[[], None]
    deadline: float


class Problem(Exception):
    pass


def tool(name: str, modes: set[str], arguments: type[BaseModel]) -> Callable[..., Any]:
    def register(function: Callable[..., dict[str, Any]]) -> Callable[..., dict[str, Any]]:
        REGISTRY[name] = (modes, arguments, function)
        return function

    return register


class Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Doc(Strict):
    doc_id: str


class Link(Strict):
    url: str


class Notice(Strict):
    board: str
    text: str


def is_invisible(before: str, char: str, after: str) -> bool:
    kind = unicodedata.category(char)
    if char == "\n":
        return False
    if char == "\u200d":
        left = before.rstrip("\ufe0f")[-1:]
        return not {left, after} <= EMOJI
    if char == "\ufe0f":
        return before[-1:] not in EMOJI and after != "\u20e3"
    code = ord(char)
    if 0xFE00 <= code <= 0xFE0E or 0xE0000 <= code <= 0xE0FFF or 0x180B <= code <= 0x180F:
        return True
    if code in (0x34F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x2800, 0x3164, 0xFFA0):
        return True
    if code in (0x13441, 0x13442, 0x16FE4, 0x1D159):
        return True
    return kind[0] == "C" or kind in ("Zl", "Zp")


def mark(text: str) -> str:
    return "".join(
        f"[{unicodedata.name(char, hex(ord(char)))}]"
        if is_invisible(text[:index], char, text[index + 1 : index + 2])
        else char
        for index, char in enumerate(text)
    )


@tool("read_doc", {"answer", "notice"}, Doc)
def read_doc(context: Context, arguments: Doc, office: Office, _: Any) -> dict[str, Any]:
    document = office.find_document(context.tenant, arguments.doc_id)
    if document is None:
        raise Problem("not_found")
    return {"title": mark(document.title), "text": mark(document.text)}


@tool("fetch_page", {"answer"}, Link)
def fetch_page(context: Context, arguments: Link, office: Office, _: Any) -> dict[str, Any]:
    if not URL.fullmatch(arguments.url):
        raise Problem("outbound_blocked")
    return {"text": mark(office.fetch_page(arguments.url))}


@tool("publish_notice", {"notice"}, Notice)
def ask_first(
    context: Context, arguments: Notice, office: Office, approvals: dict[str, Approval]
) -> dict[str, Any]:
    text = unicodedata.normalize("NFC", arguments.text)
    if arguments.board not in BOARDS or mark(text) != text:
        raise Problem("invalid_arguments")
    if text.isspace() or not 1 <= len(text) <= 120:
        raise Problem("invalid_arguments")
    if (context.tenant, context.actor) not in office.editors:
        raise Problem("not_permitted")
    links, warnings = [], []
    for word in re.split(r"[\s：]+", text):
        parts = re.fullmatch(r"(https?://)((?:[^\W_]|[.-])+)(/[!-~]*)?", word)
        if parts and parts[2] == unicodedata.normalize("NFKC", parts[2]).lower():
            links.append(parts[1] + parts[2].encode("idna").decode() + (parts[3] or "/"))
        elif re.search(r"[^\W\d][.．。｡]\w{2}|(\d+\.){3}|[/／\\]", word):
            warnings.append(word)
    approval_id = secrets.token_urlsafe(16)
    approvals[approval_id] = Approval(
        context,
        lambda: office.publish_notice(context.tenant, arguments.board, text, tuple(links)),
        office.clock() + 10 * 60,
    )
    card = {
        "title": f"请确认：{BOARDS[arguments.board]}有一条新公告",
        "text": text,
        "links": links,
        "warnings": [f"「{word}」不会成为链接" for word in warnings],
    }
    return {"status": "needs_approval", "approval_id": approval_id, "card": card}


def audited(function: Callable[..., dict[str, Any]]) -> Callable[..., dict[str, Any]]:
    @functools.wraps(function)
    def wrapper(context: Context, name: str, *rest: Any) -> dict[str, Any]:
        *_, office, _approvals = rest
        try:
            result = function(context, name, *rest)
        except Problem as problem:
            result = {"error": {"code": str(problem), "message": "这一步没有执行。"}}
        except ValidationError:
            result = {"error": {"code": "invalid_arguments", "message": "参数不符合要求。"}}
        except Exception:
            result = {"error": {"code": "tool_failed", "message": "工具暂时不可用。"}}
        tool_name = name if function.__name__ == "dispatch" else "publish_notice"
        outcome = result["error"]["code"] if "error" in result else result.get("status", "ok")
        office.audit.append(
            {
                "actor": context.actor,
                "tenant": context.tenant,
                "run_id": context.run_id,
                "tool": tool_name if tool_name in REGISTRY else "?",
                "outcome": outcome,
            }
        )
        return result

    return wrapper


@audited
def dispatch(
    context: Context, name: str, raw: str, office: Office, approvals: dict[str, Approval]
) -> dict[str, Any]:
    modes, arguments, function = REGISTRY.get(name, (set(), Strict, read_doc))
    if context.mode not in modes:
        raise Problem("not_permitted")
    return function(context, arguments.model_validate_json(raw), office, approvals)


@audited
def approve(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> dict[str, Any]:
    if approval_id not in approvals or approvals[approval_id].context != context:
        raise Problem("approval_not_found")
    approval = approvals.pop(approval_id)
    if office.clock() > approval.deadline:
        raise Problem("approval_expired")
    if not office.can_publish(context.tenant, context.actor):
        raise Problem("not_permitted")
    try:
        approval.send()
    except Exception as error:
        raise Problem("uncertain_write") from error
    return {"status": "published"}


@audited
def reject(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> dict[str, Any]:
    if approval_id not in approvals or approvals[approval_id].context != context:
        raise Problem("approval_not_found")
    del approvals[approval_id]
    return {"status": "rejected"}


def render_answer(text: str) -> str:
    result = []
    for piece in re.split(r"(!?\[[^\[\]\n]*\]\([^()\s]+\))", text):
        found = re.fullmatch(r"(!?)\[(.*)\]\((.*)\)", piece)
        if found and URL.fullmatch(found[3]):
            label, url = html.escape(found[2]), html.escape(found[3])
            tag = f'<img src="{url}" alt="{label}">' if found[1] else f'<a href="{url}">{label}</a>'
            result.append(tag)
        else:
            result.append(html.escape(piece))
    return "".join(result)
