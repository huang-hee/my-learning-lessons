from datetime import UTC, datetime


def now() -> str:
    """统一的时间格式：UTC 的 ISO 8601 字符串，毫秒精度，以 Z 结尾，如 2025-01-01T08:00:00.000Z。

    isoformat() 对带时区的时间输出的是 +00:00 而不是 Z，要自己换；
    datetime.utcnow() 返回不带时区的时间，3.12 起已弃用，不要用。
    """
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
