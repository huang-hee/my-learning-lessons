import json
from collections.abc import Mapping

from models import Citation, NoteArguments, Plan
from validation import invalid, limited_text, utf8

SCENARIO_PREFIX = "[[scenario:knowledge-note]] "
MAX_AGENT_INPUT = 8000

# Agent Core 对 save_note 的必填字段和范围，知识计划另限制为标题 80、正文 999。
TOOL_LIMITS = {"title": 100, "content": 2000}


def validate_note_arguments(arguments: Mapping[str, object]) -> None:
    if arguments.keys() != TOOL_LIMITS.keys():
        raise invalid("arguments")
    for field, limit in TOOL_LIMITS.items():
        value = arguments[field]
        if not isinstance(value, str) or not 1 <= len(value) <= limit:
            raise invalid(field)
        utf8(value, field)


def build_plan(
    answer_id: str, question: str, answer: str, citations: list[Citation], title: str
) -> Plan:
    title = limited_text(title, "title", 80)
    sources = "\n".join(
        f"- {citation['title']}（第 {citation['version']} 版，"
        f"{citation['sourceId']}，字符 {citation['start']}–{citation['end']}）"
        for citation in citations
    )
    content = f"{answer}\n\n来源\n{sources}"
    arguments = NoteArguments(title=title, content=content)
    validate_note_arguments(arguments)
    if len(content) >= 1000:
        raise invalid("content")
    plan = Plan(
        answerId=answer_id,
        question=question,
        tool="save_note",
        arguments=arguments,
        citations=citations,
    )
    json_bytes = len(json.dumps(plan, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    # base64url 不带填充，每 3 个原字节最多占 4 个 ASCII 字符。
    if len(SCENARIO_PREFIX) + (json_bytes * 4 + 2) // 3 > MAX_AGENT_INPUT:
        raise invalid("content")
    return plan
