from dataclasses import dataclass

COLUMNS = ("order_id", "day", "amount", "note")
AUDIT_COLUMNS = ("file", "line", "reason")


@dataclass(frozen=True)
class RawRow:
    file: str
    line: str
    values: tuple[object, ...]
    problem: str | None = None
