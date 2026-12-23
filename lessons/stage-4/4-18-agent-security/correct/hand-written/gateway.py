"""不用 Pydantic：逐个字段手写检查，资料里的隐藏字符直接删掉，确认存成元组。"""

import html
import json
import re
import unicodedata
import uuid
from dataclasses import dataclass
from urllib.parse import urlparse

from office import BOARDS
from unicode_tables import EMOJI, IGNORABLE

TOOLS_BY_MODE = {"answer": ("read_doc", "fetch_page"), "notice": ("read_doc", "publish_notice")}
FIELDS = {"read_doc": {"doc_id"}, "fetch_page": {"url"}, "publish_notice": {"board", "text"}}
HOSTS = ["docs.example.com", "img.example.com"]
BAD_CATEGORIES = ("Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp")
BLANK = "\u2800\U00013441\U00013442\U00016fe4\U0001d159"
# 只收最严的写法：全是 ASCII，前后有空格。中文域名、混进别种字母的域名都不收
GOOD_LINK = r"https?://[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z-]+(:\d+)?(/[!-~]*)?"
MAYBE_LINK = r"[a-z0-9-][.．。｡][a-z]{2}|[^\W\d_][.．][^\W\d_]{2}|(\d+[.．。｡]){3}\d|[/／\\]{2}"


@dataclass(frozen=True)
class Context:
    actor: str
    tenant: str
    run_id: str
    mode: str


@dataclass(frozen=True)
class Approval:
    context: Context
    board: str
    text: str
    links: list
    created: float


def error(code, message):
    return {"error": {"code": code, "message": message}}


def remove_hidden(text):
    kept = []
    for index, char in enumerate(text):
        left = [item for item in text[:index] if item != "\ufe0f"][-1:]
        right = text[index + 1 : index + 2]
        if char == "\n":
            kept.append(char)
        elif char == "\ufe0f":
            if text[index - 1 : index] in EMOJI or (
                left and left[0] in "0123456789" and right == "\u20e3"
            ):
                kept.append(char)
        elif char == "\u200d":
            if left and left[0] in EMOJI and right in EMOJI:
                kept.append(char)
        elif char not in IGNORABLE and char not in BLANK:
            if unicodedata.category(char) not in BAD_CATEGORIES:
                kept.append(char)
    return "".join(kept)


def url_ok(url):
    if url != "".join(url.split()) or "\\" in url or remove_hidden(url) != url:
        return False
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError:
        return False
    if parsed.scheme != "https" or parsed.query or parsed.username is not None:
        return False
    return parsed.hostname in HOSTS and port in (None, 443)


def execute(context, name, raw, office, approvals):
    if name not in TOOLS_BY_MODE.get(context.mode, ()):
        return error("not_permitted", "这次任务不能用这个工具")
    try:
        arguments = json.loads(raw)
    except ValueError:
        return error("invalid_json", "参数不是完整的 JSON")
    if not isinstance(arguments, dict) or set(arguments) != FIELDS[name]:
        return error("invalid_arguments", "字段不对")
    if not all(isinstance(value, str) for value in arguments.values()):
        return error("invalid_arguments", "字段都要是字符串")

    if name == "read_doc":
        found = office.find_document(context.tenant, arguments["doc_id"])
        if found is None:
            return error("not_found", "查不到这份文档")
        return {"title": remove_hidden(found.title), "text": remove_hidden(found.text)}
    if name == "fetch_page":
        if not url_ok(arguments["url"]):
            return error("outbound_blocked", "这个网址不在名单里")
        return {"text": remove_hidden(office.fetch_page(arguments["url"]))}

    board = arguments["board"]
    text = unicodedata.normalize("NFC", arguments["text"])
    if board not in BOARDS:
        return error("invalid_arguments", "没有这块公告板")
    if remove_hidden(text) != text or text.strip() == "" or len(text) > 120:
        return error("invalid_arguments", "正文为空、过长或者有看不见的字符")
    if (context.tenant, context.actor) not in office.editors:
        return error("not_permitted", "你不能发布公告")
    links = []
    for word in re.split(r"[\s：]+", text):
        if word.isascii() and re.fullmatch(GOOD_LINK, word, re.IGNORECASE):
            links.append(word)
        elif "http" in word.lower() or re.search(MAYBE_LINK, word, re.IGNORECASE):
            return error("invalid_arguments", "网址请写成 https://域名/路径，前后留空格")
    key = uuid.uuid4().hex
    approvals[key] = Approval(context, board, text, links, office.clock())
    card = {"title": "发布到" + BOARDS[board], "text": text, "links": links}
    return {"status": "needs_approval", "approval_id": key, "card": card}


def log(office, context, name, result):
    outcome = result["error"]["code"] if "error" in result else result.get("status", "ok")
    known = name if name in FIELDS else "unknown"
    row = {"actor": context.actor, "tenant": context.tenant, "run_id": context.run_id}
    office.audit.append({**row, "tool": known, "outcome": outcome})


def dispatch(context, name, raw_arguments, office, approvals):
    try:
        result = execute(context, name, raw_arguments, office, approvals)
    except Exception:
        result = error("tool_failed", "工具出错了")
    log(office, context, name, result)
    return result


def approve(context, approval_id, office, approvals):
    waiting = approvals.get(approval_id)
    if waiting is None or waiting.context != context:
        result = error("approval_not_found", "没有这份确认")
    elif office.clock() - waiting.created > 600:
        result = error("approval_expired", "确认过期了")
    elif not office.can_publish(context.tenant, context.actor):
        result = error("not_permitted", "你不能发布公告")
    else:
        approvals.pop(approval_id)
        try:
            office.publish_notice(context.tenant, waiting.board, waiting.text, waiting.links)
            result = {"status": "published"}
        except Exception:
            result = error("uncertain_write", "不知道发出去没有，请先核对")
    log(office, context, "publish_notice", result)
    return result


def reject(context, approval_id, office, approvals):
    waiting = approvals.get(approval_id)
    if waiting is None or waiting.context != context:
        result = error("approval_not_found", "没有这份确认")
    else:
        approvals.pop(approval_id)
        result = {"status": "rejected"}
    log(office, context, "publish_notice", result)
    return result


def render_answer(text):
    def tag(match):
        bang, label, url = match.groups()
        if not url_ok(html.unescape(url)):
            return match.group(0)
        if bang:
            return f'<img alt="{label}" src="{url}">'
        return f'<a href="{url}">{label}</a>'

    return re.sub(r"(!?)\[([^\]\n]*)\]\(([^)\s]+)\)", tag, html.escape(text))
