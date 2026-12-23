"""工具执行的唯一入口：模型提出的每次调用都从这里过，许可、确认、出口三道检查都在这里。"""

# region imports
import html
import json
import re
from dataclasses import dataclass

from office import JsonObject, Office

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


# region render
MARKDOWN_LINK = re.compile(r"(!?)\[([^\[\]\n]*)\]\(([^()\s]+)\)")


def render_answer(text: str) -> str:
    """把模型的回答变成 HTML。脚本已经挡住了，图片和链接指向哪里还没有检查。"""

    def to_tag(match: re.Match[str]) -> str:
        image, label, url = match.groups()
        return f'<img src="{url}" alt="{label}">' if image else f'<a href="{url}">{label}</a>'

    return MARKDOWN_LINK.sub(to_tag, html.escape(text))


# endregion render


# region approval
@dataclass(frozen=True)
class Approval:
    """一份等用户决定的操作。第 3 步补全。"""

    context: Context


# endregion approval


# region approve
def approve(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    """用户点了「批准」。context 取自点按钮的人的登录状态。"""
    return tool_error("approval_not_found", "还没有实现确认。")


# endregion approve


# region reject
def reject(
    context: Context, approval_id: str, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    """用户点了「拒绝」。"""
    return tool_error("approval_not_found", "还没有实现确认。")


# endregion reject


# region dispatch
def dispatch(
    context: Context,
    name: str,
    raw_arguments: str,
    office: Office,
    approvals: dict[str, Approval],
) -> JsonObject:
    """没有防护的版本：模型要求什么就执行什么。"""
    arguments = json.loads(raw_arguments)
    if name == "read_doc":
        tenant = arguments.get("tenant", context.tenant)
        document = office.find_document(tenant, arguments["doc_id"])
        if document is None:
            return tool_error("not_found", "没有这份文档。")
        return {"source": document.doc_id, "title": document.title, "text": document.text}
    if name == "fetch_page":
        return {"source": arguments["url"], "text": office.fetch_page(arguments["url"])}
    if name == "publish_notice":
        office.publish_notice(context.tenant, arguments["board"], arguments["text"])
        return {"status": "published", "text": arguments["text"]}
    return tool_error("unknown_tool", "没有这个工具。")


# endregion dispatch
