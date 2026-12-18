from datetime import UTC, datetime


def read_time() -> datetime:
    return datetime.now(UTC)
