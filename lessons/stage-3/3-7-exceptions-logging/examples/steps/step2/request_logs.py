import logging
from collections.abc import Sequence
from typing import TextIO

from executor import ToolCall, run_batch


def make_handler(stream: TextIO) -> logging.StreamHandler[TextIO]:
    return logging.StreamHandler(stream)


async def handle_request(
    request_id: str, calls: Sequence[ToolCall], logger: logging.Logger
) -> list[str]:
    return await run_batch(calls)
