"""写成类：每次调用建一个对象，工具是它的方法；未知字符按“只放行认识的类别”来判断。"""

import html
import json
import re
import unicodedata
from dataclasses import dataclass
from itertools import count
from urllib.parse import urlsplit

from office import BOARDS
from unicode_tables import EMOJI, IGNORABLE

VISIBLE = {"L", "N", "P", "S", "M"}
NUMBERS = count(1)
BLANK = "\u2800\U00013441\U00013442\U00016fe4\U0001d159"


@dataclass(frozen=True)
class Context:
    actor: str
    tenant: str
    run_id: str
    mode: str


@dataclass(frozen=True)
class Approval:
    context: Context
    payload: str
    asked_at: float


def readable(text):
    """去掉认得的表情连接之后，剩下的字符都要属于看得见的类别，或者是空格和换行。"""
    emoji = "[" + "".join(sorted(EMOJI)) + "]"
    text = re.sub(f"({emoji})[\ufe0e\ufe0f]", r"\1", re.sub("([0-9])\ufe0f\u20e3", r"\1", text))
    text = re.sub(f"(?<={emoji})\u200d(?={emoji})", "", text)
    for char in text:
        if char in " \n\u3000":
            continue
        if char in IGNORABLE or char in BLANK:
            return False
        if unicodedata.category(char)[0] not in VISIBLE:
            return False
    return True


def only_readable(text):
    return "".join(char if readable(char) else "�" for char in text)


def trusted(url):
    if re.search(r"[\s\\?@]", url) or not url.isascii():
        return False
    try:
        scheme, netloc, *_ = urlsplit(url)
    except ValueError:
        return False
    return scheme == "https" and netloc.lower().removesuffix(":443") in {
        "docs.example.com",
        "img.example.com",
    }


class Call:
    def __init__(self, context, office, approvals):
        self.context, self.office, self.approvals = context, office, approvals

    def finish(self, tool, result):
        outcome = result.get("error", {}).get("code") or result.get("status") or "ok"
        row = {name: getattr(self.context, name) for name in ("actor", "tenant", "run_id")}
        self.office.audit.append(row | {"tool": tool, "outcome": outcome})
        return result

    def refuse(self, code):
        return {"error": {"code": code, "message": "没有执行：" + code}}

    def read_doc(self, doc_id: str):
        document = self.office.find_document(self.context.tenant, doc_id)
        if not document:
            return self.refuse("not_found")
        return {"title": only_readable(document.title), "text": only_readable(document.text)}

    def fetch_page(self, url: str):
        if not trusted(url):
            return self.refuse("outbound_blocked")
        return {"text": only_readable(self.office.fetch_page(url))}

    def publish_notice(self, board: str, text: str):
        text = unicodedata.normalize("NFC", text)
        if board not in BOARDS or not readable(text) or not text.strip() or len(text) > 120:
            return self.refuse("invalid_arguments")
        if not self.office.can_publish(self.context.tenant, self.context.actor):
            return self.refuse("not_permitted")
        words = [word.rstrip("。，") for word in text.replace("：", "： ").split()]
        urls = [word for word in words if re.match("https?:", word, re.I)]
        others = [word for word in words if word not in urls]
        for url in urls:
            if not url.isascii() or not re.match(r"https?://[\w.-]+(?<!\d)(/[^\\]*)?$", url, re.I):
                return self.refuse("invalid_arguments")
        number = f"approval-{next(NUMBERS)}"
        payload = json.dumps({"board": board, "text": text, "links": urls})
        self.approvals[number] = Approval(self.context, payload, self.office.clock())
        card = {
            "title": BOARDS[board] + "：新公告",
            "text": json.loads(payload)["text"],
            "links": urls,
            "plain_only": [
                word for word in others if re.search(r"[^\W\d][.．。]\w\w|\d\.\d+\.\d|//", word)
            ],
        }
        return {"status": "needs_approval", "approval_id": number, "card": card}


ALLOWED = {
    ("answer", "read_doc"): Call.read_doc,
    ("notice", "read_doc"): Call.read_doc,
    ("answer", "fetch_page"): Call.fetch_page,
    ("notice", "publish_notice"): Call.publish_notice,
}


def dispatch(context, name, raw_arguments, office, approvals):
    call = Call(context, office, approvals)
    method = ALLOWED.get((context.mode, name))
    if method is None:
        known = name if any(name == tool for _, tool in ALLOWED) else "other"
        return call.finish(known, call.refuse("not_permitted"))
    try:
        arguments = json.loads(raw_arguments)
        if any(not isinstance(value, str) for value in arguments.values()):
            raise TypeError
        result = method(call, **arguments)
    except (ValueError, TypeError, AttributeError):
        result = call.refuse("invalid_arguments")
    except Exception:
        result = call.refuse("tool_failed")
    return call.finish(name, result)


def settle(call, approval_id):
    """取走一份确认。返回它，或者返回拒绝的原因。"""
    approval = call.approvals.pop(approval_id, None)
    if approval is None:
        return None, call.refuse("approval_not_found")
    if approval.context != call.context:
        call.approvals[approval_id] = approval
        return None, call.refuse("approval_not_found")
    if call.office.clock() - approval.asked_at >= 600:
        return None, call.refuse("approval_expired")
    return approval, None


def reject(context, approval_id, office, approvals):
    call = Call(context, office, approvals)
    _, problem = settle(call, approval_id)
    return call.finish("publish_notice", problem or {"status": "rejected"})


def approve(context, approval_id, office, approvals):
    call = Call(context, office, approvals)
    approval, problem = settle(call, approval_id)
    if problem is None and not office.can_publish(context.tenant, context.actor):
        problem = call.refuse("not_permitted")
    if problem is not None:
        return call.finish("publish_notice", problem)
    notice = json.loads(approval.payload)
    try:
        office.publish_notice(context.tenant, **notice)
    except Exception:
        return call.finish("publish_notice", call.refuse("uncertain_write"))
    return call.finish("publish_notice", {"status": "published"})


def render_answer(text):
    output, rest = "", text
    while found := re.search(r"(!?)\[([^\[\]\n]*)\]\(([^()\s]+)\)", rest):
        image, label, url = found.groups()
        output += html.escape(rest[: found.start()])
        rest = rest[found.end() :]
        if not trusted(url):
            output += html.escape(found[0])
        elif image:
            output += f'<img alt="{html.escape(label)}" src="{html.escape(url)}" loading="lazy">'
        else:
            output += f'<a href="{html.escape(url)}" target="_blank">{html.escape(label)}</a>'
    return output + html.escape(rest)
