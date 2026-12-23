"""同一份 Pydantic 模型，两家的严格模式各会拒绝哪里。规则取自两家文档，只列常碰到的几条。"""

from collections.abc import Iterator
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field


# region models
class LooseReport(BaseModel):
    summary: str
    phone: str | None = None
    severity: Annotated[int, Field(ge=1, le=5)]


class StrictReport(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    summary: str
    phone: Annotated[str | None, Field(description="工单里的电话，没写就填 null")]
    severity: Annotated[int, Field(description="1 到 5 的整数，5 最严重")]


# endregion models


# region lint
OPENAI_UNSUPPORTED = {"allOf", "not", "if", "then", "else", "dependentRequired"}
ANTHROPIC_UNSUPPORTED = {"oneOf", "not", "minimum", "maximum", "multipleOf"}


def objects(node: Any, path: str = "根对象") -> Iterator[tuple[str, dict[str, Any]]]:
    """逐层取出每一段 Schema。properties 的键是字段名，不能当成关键字检查。"""
    if not isinstance(node, dict):
        return
    yield path, node
    for name, child in node.get("properties", {}).items():
        yield from objects(child, name)
    for name, child in node.get("$defs", {}).items():
        yield from objects(child, name)
    yield from objects(node.get("items"), f"{path} 的元素")
    for child in node.get("anyOf", []):
        yield from objects(child, path)


def problems(schema: dict[str, Any]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {"OpenAI": [], "Anthropic": []}
    for path, node in objects(schema):
        if node.get("type") == "object":
            if node.get("additionalProperties") is not False:
                for vendor in found.values():
                    vendor.append(f"{path}：缺少 additionalProperties: false")
            optional = set(node.get("properties", {})) - set(node.get("required", []))
            for name in sorted(optional):
                found["OpenAI"].append(f"{name}：没有列入 required")
        for keyword in sorted(OPENAI_UNSUPPORTED & node.keys()):
            found["OpenAI"].append(f"{path}：不支持 {keyword}")
        for keyword in sorted(ANTHROPIC_UNSUPPORTED & node.keys()):
            found["Anthropic"].append(f"{path}：不支持 {keyword}")
    return found


# endregion lint


if __name__ == "__main__":
    for model in (LooseReport, StrictReport):
        print(model.__name__)
        for vendor, notes in problems(model.model_json_schema()).items():
            print(f"  {vendor}：{'；'.join(notes) or '没有发现问题'}")
