# region source
import logging
import sys
from dataclasses import dataclass, field

logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(message)s")


@dataclass
class ToolRequest:
    name: str
    token: str


@dataclass
class SafeToolRequest:
    name: str
    token: str = field(repr=False)


logging.info("收到 %s", ToolRequest("search", "demo-token"))
logging.info("收到 %s", SafeToolRequest("search", "demo-token"))
# endregion source
