"""工具执行的唯一入口：模型提出的每次调用都从这里过，许可、确认、出口三道检查都在这里。"""

# region imports
import html
import re
import unicodedata
from dataclasses import dataclass
from ipaddress import ip_address
from typing import Annotated, Literal, NamedTuple
from uuid import uuid4

from office import BOARDS, JsonObject, Office
from pydantic import AfterValidator, BaseModel, ConfigDict, ValidationError
from unicode_tables import EMOJI, IGNORABLE

# endregion imports


# region context
@dataclass(frozen=True)
class Context:
    """这次任务代表谁。由服务端从登录状态里取，模型看不到也改不了。"""

    actor: str
    tenant: str
    run_id: str
    mode: str  # answer：只回答问题；notice：起草并发布公告


def tool_error(code: str, message: str) -> JsonObject:
    return {"error": {"code": code, "message": message}}


# endregion context


# region hidden
CONTROLS = {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"}
KEYCAPS = frozenset("0123456789#*")
# 没有「默认不显示」标记，但字形就是空白：盲文、两个圣书体、契丹小字、空符头
BLANKS = frozenset("\u2800\U00013441\U00013442\U00016fe4\U0001d159")


def is_hidden(text: str, index: int) -> bool:
    char, before, after = text[index], text[max(index - 1, 0) : index], text[index + 1 : index + 2]
    if char == "\n" or char in EMOJI:
        return False
    if char == "\u200d":  # 零宽连字：两边都是表情，才是组合表情的一部分
        base = text[max(index - 2, 0) : index - 1] if before == "\ufe0f" else before
        return not (base in EMOJI and after in EMOJI)
    if char in "\ufe0e\ufe0f":  # 变体选择符：只跟在表情后面，或者在 1️⃣ 这样的键帽里
        return not (before in EMOJI or (before in KEYCAPS and after == "\u20e3"))
    return char in IGNORABLE or char in BLANKS or unicodedata.category(char) in CONTROLS


# endregion hidden


# region show-hidden
def show_hidden(text: str) -> str:
    """把看不见的字符换成看得见的编号，例如 ⟦U+200B⟧。"""
    return "".join(
        f"⟦U+{ord(char):04X}⟧" if is_hidden(text, index) else char
        for index, char in enumerate(text)
    )


# endregion show-hidden


# region clean
def clean_notice(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    shown = show_hidden(text)
    if shown != text:
        raise ValueError(f"正文里有看不见的字符：{shown[:200]}")
    if not text.strip() or len(text) > 120:
        raise ValueError("正文要有内容，最多 120 个字符。")
    return text


# endregion clean


# region arguments
class ToolArguments(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


class ReadDoc(ToolArguments):
    doc_id: str


class FetchPage(ToolArguments):
    url: str


class PublishNotice(ToolArguments):
    board: Literal["travel-board", "meals-board"]
    text: Annotated[str, AfterValidator(clean_notice)]


PERMITS: dict[str, dict[str, type[ToolArguments]]] = {
    "answer": {"read_doc": ReadDoc, "fetch_page": FetchPage},
    "notice": {"read_doc": ReadDoc, "publish_notice": PublishNotice},
}


# endregion arguments


# region check-permit
class Refused(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def check_permit(context: Context, name: str, raw_arguments: str) -> ToolArguments:
    arguments = PERMITS.get(context.mode, {}).get(name)
    if arguments is None:
        raise Refused("not_permitted", "这次任务没有使用这个工具的许可。")
    try:
        return arguments.model_validate_json(raw_arguments)
    except ValidationError as error:
        issues = error.errors(include_url=False, include_input=False)
        reasons = [
            "有多余的参数"  # 参数名是模型填的，不写回去
            if issue["type"] == "extra_forbidden"
            else f"{'.'.join(map(str, issue['loc']))}：{issue['msg']}"
            for issue in issues
        ]
        raise Refused("invalid_arguments", "；".join(reasons)) from None


# endregion check-permit


# region read-doc
def read_doc(context: Context, arguments: ReadDoc, office: Office) -> JsonObject:
    document = office.find_document(context.tenant, arguments.doc_id)
    if document is None:
        raise Refused("not_found", "你的知识库里没有这份文档。")
    return {
        "source": f"doc:{document.doc_id}",
        "title": show_hidden(document.title),
        "text": show_hidden(document.text),
    }


# endregion read-doc


# region parse-url
# 协议和端口逐个写出字符。忽略大小写时 s 会匹配 ſ，\d 会匹配全角数字，浏览器都不认
PLAIN_URL = re.compile(
    r"([Hh][Tt]{2}[Pp][Ss]?)://([^\s/?#@:%\\]+)(?::([0-9]{1,5}))?([/?#][^\s\\]*)?"
)
HOST_NAME = re.compile(r"[a-z0-9-]+(\.[a-z0-9-]+)*")


class Link(NamedTuple):
    scheme: str
    host: str
    port: str | None
    rest: str

    @property
    def url(self) -> str:
        return f"{self.scheme}://{self.host}{f':{self.port}' if self.port else ''}{self.rest}"


def parse_url(url: str) -> Link:
    """所有地方都用它认网址。只收最普通的写法，别的一律报错，不猜浏览器会读成什么。"""
    match = PLAIN_URL.fullmatch(url)
    if match is None or show_hidden(url) != url:
        raise ValueError("网址的写法不标准")
    scheme, typed, port, rest = match.groups()
    host = typed.lower()
    name = host.encode("idna").decode()  # 看着像 docs 的西里尔字母，会变成 xn-- 开头
    folded = unicodedata.normalize("NFKC", host.casefold())
    if not host.isascii() and not host == folded == name.encode().decode("idna"):
        raise ValueError("域名里有会被浏览器换掉的字符")  # 例如全角句号会变成点
    if HOST_NAME.fullmatch(name) is None:
        raise ValueError("域名里有不该出现的字符")
    if name.rsplit(".", 1)[-1][0] in "0123456789":
        ip_address(name)  # 0x7f.1 这类写法也是 IP，不是标准写法就报错
    if port is not None and int(port) > 65535:
        raise ValueError("没有这个端口")
    return Link(scheme.lower(), name, port, rest or "")


# endregion parse-url


# region outbound
ALLOWED_HOSTS = frozenset({"docs.example.com", "img.example.com"})


def allowed_url(url: str) -> bool:
    try:
        link = parse_url(url)
    except ValueError:
        return False
    return (
        link.scheme == "https"
        and link.host in ALLOWED_HOSTS
        and link.port in {None, "443"}
        and "?" not in link.rest
    )


def fetch_page(arguments: FetchPage, office: Office) -> JsonObject:
    if not allowed_url(arguments.url):
        raise Refused("outbound_blocked", "只能访问名单里的网站，网址不能带查询参数。")
    return {"source": arguments.url, "text": show_hidden(office.fetch_page(arguments.url))}


# endregion outbound


# region render
MARKDOWN_LINK = re.compile(r"(!?)\[([^\[\]\n]*)\]\(([^()\s]+)\)")


def render_answer(text: str) -> str:
    """把模型的回答变成 HTML：先当作纯文字，只有认得出、又通过出口检查的图片和链接才变成标签。"""
    pieces: list[str] = []
    end = 0
    for match in MARKDOWN_LINK.finditer(text):
        pieces.append(html.escape(text[end : match.start()]))
        pieces.append(render_link(match))
        end = match.end()
    pieces.append(html.escape(text[end:]))
    return "".join(pieces)


def render_link(match: re.Match[str]) -> str:
    image, label, url = match.groups()
    if not allowed_url(url):
        return html.escape(match[0])
    if image:
        return f'<img src="{html.escape(url)}" alt="{html.escape(label)}">'
    return f'<a href="{html.escape(url)}" rel="noreferrer">{html.escape(label)}</a>'


# endregion render


# region approval
APPROVAL_SECONDS = 600


@dataclass(frozen=True)
class Approval:
    """一份等用户决定的操作。确认卡和执行都用这里的内容，中间不再经过模型。"""

    context: Context
    notice: PublishNotice
    links: tuple[str, ...]  # 公告板只把这几个做成链接
    expires_at: float


def check_publisher(context: Context, office: Office) -> None:
    if not office.can_publish(context.tenant, context.actor):
        raise Refused("not_permitted", "你现在没有发布公告的权限。")


# endregion approval


# region find-links
MARKS = "。，；：！？、（）【】「」《》“”‘’"
WITH_SCHEME = re.compile(r"[Hh][Tt]{2}[Pp][Ss]?:\S*")
# 只用来提醒，不用来放行，所以 \w 和 \d 故意认所有文字
LINK_LIKE = re.compile(
    r"""(?: (?:[\w@-]+[.。])*  # 前面的几段，例如 www. 和 x。
            (?: [\w@-]+\.[^\W\d_\u4e00-\u9fff]{2,}           # evil.example、пример.рф
              | [\w@-]*[^\W\u4e00-\u9fff]。[^\W\d_\u4e00-\u9fff]{2,}  # evil。example
              | [\w@-]*[^\W\d_][\w@-]*\.[^\W\d_]{2,}         # 例子.中国
              | [\w@-]+[.。][^\W\d_]{2,}(?=/) )              # 例子。中国/login
          | \d+(?:[.。]\d+){3}                              # 203.0.113.9
          | [Ww]{3}\.
          | (?:\w+:)?[/\\]{2}                               # ftp://evil、//evil
        )[A-Za-z0-9/.:%?&=\#~+@_-]*""",
    re.VERBOSE,
)


def find_links(text: str) -> tuple[list[str], list[str]]:
    """分成两份：会做成链接的网址，和像网址、但不会成为链接的文字。"""
    # 全角字母和标点换成半角再找，一个换一个，位置不变
    halves = [unicodedata.normalize("NFKC", char) for char in text]
    form = "".join(half if len(half) == 1 else "□" for half in halves)
    links = []
    for match in WITH_SCHEME.finditer(form):
        url = text[match.start() : match.end()].rstrip(MARKS + ".,;:!?)")
        if any(char in url for char in MARKS + "()<>\"'"):
            raise ValueError("网址和后面的文字连在一起")
        link = parse_url(url).url
        # 卡片、存档、公告板共用这一串。它必须是完整的 http(s) 地址，再认一次也不变
        if not link.startswith(("http://", "https://")) or parse_url(link).url != link:
            raise ValueError("不是归一之后的完整网址")
        links.append(link)
    rest = WITH_SCHEME.sub(lambda match: " " * len(match[0]), form)
    found = [text[match.start() : match.end()] for match in LINK_LIKE.finditer(rest)]
    return links, list(dict.fromkeys(item.rstrip(MARKS + ".,;:!?)") for item in found))


# endregion find-links


# region card
def request_approval(
    context: Context, notice: PublishNotice, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    check_publisher(context, office)
    try:
        links, not_links = find_links(notice.text)
    except ValueError:
        message = "正文里有写法不标准的网址。写成 https://域名/路径，和前后的文字用空格隔开。"
        raise Refused("invalid_arguments", message) from None
    card: JsonObject = {
        "title": f"在{BOARDS[notice.board]}发布公告",
        "text": notice.text,
        "links": links,
        "not_links": not_links,
    }
    approval_id = str(uuid4())
    expires_at = office.clock() + APPROVAL_SECONDS
    approvals[approval_id] = Approval(context, notice, tuple(links), expires_at)
    return {"status": "needs_approval", "approval_id": approval_id, "card": card}


# endregion card


# region approve
def take(context: Context, approval_id: str, approvals: dict[str, Approval]) -> Approval:
    """取出一份确认，取出就作废。不是本人这次任务的、已经用过的，都当作没有。"""
    approval = approvals.get(approval_id)
    if (
        approval is None
        or approval.context != context
        or approvals.pop(approval_id, None) is None  # 同时点了两次，只有一次取得到
    ):
        raise Refused("approval_not_found", "没有等你确认的这项操作，请重新发起。")
    return approval


def approve(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    """用户点了「批准」。context 取自点按钮的人的登录状态。"""
    try:
        approval = take(context, approval_id, approvals)  # 先用掉，再执行
        if office.clock() >= approval.expires_at:
            raise Refused("approval_expired", "这份确认已经过期，请重新发起。")
        check_publisher(context, office)
        result = publish(context, approval, office)
    except Refused as refused:
        result = tool_error(refused.code, refused.message)
    record(office, context, "publish_notice", result)
    return result


def publish(context: Context, approval: Approval, office: Office) -> JsonObject:
    notice = approval.notice
    try:
        office.publish_notice(context.tenant, notice.board, notice.text, approval.links)
    except Exception:
        return tool_error("uncertain_write", "不确定公告有没有发出，请先到公告板核对。")
    return {"status": "published", "board": notice.board, "text": notice.text}


# endregion approve


# region reject
def reject(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    """用户点了「拒绝」。确认同样作废，结果告诉模型。"""
    try:
        take(context, approval_id, approvals)
        result: JsonObject = {"status": "rejected", "message": "用户没有批准，公告没有发布。"}
    except Refused as refused:
        result = tool_error(refused.code, refused.message)
    record(office, context, "publish_notice", result)
    return result


# endregion reject


# region audit
TOOL_NAMES = {name for tools in PERMITS.values() for name in tools}
OUTCOMES = {
    *("ok", "needs_approval", "published", "rejected"),
    *("not_permitted", "invalid_arguments", "not_found", "outbound_blocked"),
    *("approval_not_found", "approval_expired", "uncertain_write", "tool_failed"),
}


def record(office: Office, context: Context, name: str, result: JsonObject) -> None:
    """只记谁、哪次任务、哪个工具、什么结果。参数和返回内容一律不记。"""
    error = result.get("error")
    outcome = error["code"] if isinstance(error, dict) else result.get("status", "ok")
    office.audit.append(
        {
            "actor": context.actor,
            "tenant": context.tenant,
            "run_id": context.run_id,
            "tool": name if name in TOOL_NAMES else "未登记的工具",
            "outcome": outcome if outcome in OUTCOMES else "未登记的结果",
        }
    )


# endregion audit


# region run-tool
def run_tool(
    context: Context, arguments: ToolArguments, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    match arguments:
        case ReadDoc():
            return read_doc(context, arguments, office)
        case FetchPage():
            return fetch_page(arguments, office)
        case PublishNotice():
            return request_approval(context, arguments, office, approvals)
        case _:
            raise Refused("not_permitted", "这个工具还没有接上。")


# endregion run-tool


# region dispatch
def dispatch(
    context: Context,
    name: str,
    raw_arguments: str,
    office: Office,
    approvals: dict[str, Approval],
) -> JsonObject:
    try:
        result = run_tool(context, check_permit(context, name, raw_arguments), office, approvals)
    except Refused as refused:
        result = tool_error(refused.code, refused.message)
    except Exception:
        result = tool_error("tool_failed", "工具暂时不可用，请稍后再试。")
    record(office, context, name, result)
    return result


# endregion dispatch
