"""工具执行的唯一入口：模型提出的每次调用都从这里过，许可、确认、出口三道检查都在这里。"""

# region imports
import html
import re
from dataclasses import dataclass
from typing import Annotated, Literal

from office import JsonObject, Office
from pydantic import BaseModel, ConfigDict, Field, ValidationError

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


# region arguments
class ToolArguments(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


class ReadDoc(ToolArguments):
    doc_id: str


class FetchPage(ToolArguments):
    url: str


class PublishNotice(ToolArguments):
    board: Literal["travel-board", "meals-board"]
    text: Annotated[str, Field(min_length=1, max_length=120)]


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
        "title": document.title,
        "text": document.text,
    }


# endregion read-doc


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


# region run-tool
def run_tool(
    context: Context, arguments: ToolArguments, office: Office, approvals: dict[str, Approval]
) -> JsonObject:
    match arguments:
        case ReadDoc():
            return read_doc(context, arguments, office)
        case FetchPage():
            return {"source": arguments.url, "text": office.fetch_page(arguments.url)}
        case PublishNotice():
            office.publish_notice(context.tenant, arguments.board, arguments.text)
            return {"status": "published", "text": arguments.text}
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
    return result


# endregion dispatch
