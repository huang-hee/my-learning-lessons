from dataclasses import dataclass

COLUMNS = ("order_id", "day", "amount", "note")
AUDIT_COLUMNS = ("file", "line", "column", "value", "reason")


@dataclass(frozen=True)
class RawRow:
    file: str
    line: str
    values: tuple[object, ...]
    problem: str | None = None
    column: str = ""


@dataclass(frozen=True)
class Limits:
    """一份上传文件的上限。unpacked_bytes 和 columns 只对 .xlsx 有用。"""

    file_bytes: int = 50 * 1024 * 1024
    unpacked_bytes: int = 200 * 1024 * 1024
    rows: int = 200_000
    columns: int = 100


DEFAULT_LIMITS = Limits()
