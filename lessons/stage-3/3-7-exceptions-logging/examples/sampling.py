# region filter
import logging
import sys
import zlib


class SampleByRequest(logging.Filter):
    """WARNING 以上和请求之外的全留；其余按请求编号留一部分，同一个请求要么全留要么全丢。"""

    def __init__(self, percent: int) -> None:
        super().__init__()
        self.percent = percent

    def filter(self, record: logging.LogRecord) -> bool:
        request_id = record.__dict__.get("request_id")
        if record.levelno >= logging.WARNING or request_id is None:
            return True
        return zlib.crc32(request_id.encode()) % 100 < self.percent


# endregion filter


# region probe
handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(logging.Formatter("%(request_id)s %(levelname)s %(message)s"))
handler.addFilter(SampleByRequest(percent=20))
logger = logging.getLogger("lesson.sampling")
logger.setLevel(logging.INFO)
logger.propagate = False
logger.addHandler(handler)

logger.info("服务启动", extra={"request_id": None})
for number in range(1, 11):
    fields = {"request_id": f"req-{number}"}
    logger.info("开始", extra=fields)
    if number == 7:
        logger.error("工具失败", extra=fields)
    logger.info("结束", extra=fields)
# endregion probe
