from collections.abc import Iterable, Mapping

from fastapi import Request
from pydantic import BaseModel, ValidationError

from agent_core.web.errors import invalid_request

# 位置的第一段是参数来源时去掉它，剩下的第一段才是字段名
SOURCES = ("body", "header", "query", "path")


async def read_json_body[M: BaseModel](request: Request, model: type[M]) -> M:
    """在处理函数里读取、校验请求体，不把它声明成处理函数的参数。原因有两个：

    - 规格要求按 JSON 解析、不看 Content-Type；FastAPI 遇到 text/plain 会直接判为不合法。
    - 确认接口要先判断任务和工具调用是否存在（不存在时不管请求体是否合法都返回 404），
      而 FastAPI 解析请求体发生在处理函数执行之前。

    model_validate_json 自己解析 JSON，字符串里有落单的代理码点时报错，位置为空，记为 body。
    """
    try:
        return model.model_validate_json(await request.body())
    except ValidationError as error:
        raise invalid_request(fields_of(error.errors())) from error


def fields_of(errors: Iterable[Mapping[str, object]]) -> list[str]:
    """把 Pydantic 的出错位置换成规格里的字段名。

    FastAPI 报的位置形如 ("body", "input")、("header", "Idempotency-Key")，
    自己校验时是 ("decision",)。位置为空，或者只剩数字（如 ("body", 9) 表示 JSON 第 9 个字符出错），
    说明请求体整体不对，记为 body。
    """
    fields: list[str] = []
    for item in errors:
        loc = item.get("loc")
        parts = list(loc) if isinstance(loc, tuple | list) else []
        if parts and parts[0] in SOURCES and len(parts) > 1:
            parts = parts[1:]
        name = (
            parts[0] if parts and isinstance(parts[0], str) and parts[0] not in SOURCES else "body"
        )
        if name not in fields:
            fields.append(name)
    return fields or ["body"]
