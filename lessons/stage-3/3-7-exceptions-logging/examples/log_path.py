import logging
import sys


# region route
def attach(logger: logging.Logger, label: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter(f"{label} %(levelname)s %(message)s"))
    logger.addHandler(handler)


root = logging.getLogger()
attach(root, "根")
logger = logging.getLogger("lesson.tool")
attach(logger, "子")
logger.setLevel(logging.INFO)

logger.info("执行 %s", "lookup")
logger.propagate = False
logger.info("执行 %s", "lookup")
logger.setLevel(logging.WARNING)
logger.info("这条 INFO 不输出")
# endregion route


# region lazy-and-stack
class Label:
    def __str__(self) -> str:
        print("正在生成描述")
        return "lookup"


logger.debug("准备执行 %s", Label())
logger.warning("准备执行 %s", Label())

try:
    raise ValueError("示例里的固定消息")
except ValueError:
    logger.exception("工具失败")
# endregion lazy-and-stack
