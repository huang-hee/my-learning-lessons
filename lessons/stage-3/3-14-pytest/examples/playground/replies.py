import logging
from collections.abc import AsyncIterator

logger = logging.getLogger(__name__)


async def save_reply(chunks: AsyncIterator[str], saved: list[str]) -> None:
    parts: list[str] = []
    try:
        async for chunk in chunks:
            parts.append(chunk)
    finally:
        saved.append("".join(parts))
        logger.info("reply_saved", extra={"size": len(saved[-1])})
