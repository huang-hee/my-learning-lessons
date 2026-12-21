import re

IDENTIFIER = re.compile(r"[A-Za-z0-9_-]+")
VERSION = re.compile(r"[1-9][0-9]{0,15}")
MAX_VERSION = (1 << 53) - 1


class KnowledgeError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        field: str | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.retryable = retryable
        self.field = field


def invalid(field: str, *, status: int = 400) -> KnowledgeError:
    return KnowledgeError(status, "invalid_request", f"参数 {field} 无效", field=field)


def not_found() -> KnowledgeError:
    return KnowledgeError(404, "not_found", "资源不存在")


def identifier(value: object, field: str) -> str:
    if not isinstance(value, str) or IDENTIFIER.fullmatch(value) is None:
        raise invalid(field)
    return value


def positive_version(value: object) -> int:
    if type(value) is not int or not 1 <= value <= MAX_VERSION:
        raise invalid("version")
    return value


def utf8(value: object, field: str) -> bytes:
    if not isinstance(value, str):
        raise invalid(field)
    try:
        return value.encode("utf-8")
    except UnicodeEncodeError as error:
        raise invalid(field) from error


def limited_text(value: object, field: str, limit: int) -> str:
    if not isinstance(value, str):
        raise invalid(field)
    normalized = value.strip()
    if not 1 <= len(normalized) <= limit:
        raise invalid(field)
    utf8(normalized, field)
    return normalized


def document_text(value: object) -> str:
    if not isinstance(value, str) or not value.strip() or len(utf8(value, "text")) > 32_000:
        raise invalid("text")
    return value
