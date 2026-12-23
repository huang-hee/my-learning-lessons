# region sink
import asyncio
import logging
import queue
import time
from contextvars import ContextVar
from logging.handlers import QueueHandler, QueueListener

request_id: ContextVar[str] = ContextVar("request_id", default="-")


class SlowHandler(logging.Handler):
    """每写一条要等 50 毫秒，代替变慢的磁盘或日志服务。"""

    def emit(self, record: logging.LogRecord) -> None:
        time.sleep(0.05)


logger = logging.getLogger("lesson.slow")
logger.setLevel(logging.INFO)
logger.propagate = False


# endregion sink


# region pause
async def longest_pause() -> float:
    """一边写 10 条日志，一边每 5 毫秒报一次到，返回两次报到之间最长隔了多久。"""
    gaps = []

    async def tick() -> None:
        last = time.perf_counter()
        while True:
            await asyncio.sleep(0.005)
            now = time.perf_counter()
            gaps.append(now - last)
            last = now

    ticker = asyncio.create_task(tick())
    await asyncio.sleep(0.02)
    for number in range(10):
        logger.info("第 %s 条", number)
    await asyncio.sleep(0.02)
    ticker.cancel()
    return max(gaps)


# endregion pause


# region compare
slow = SlowHandler()
logger.addHandler(slow)
print(f"直接写：事件循环最长停了 {asyncio.run(longest_pause()) * 1000:.0f} 毫秒")
logger.removeHandler(slow)

lines: queue.SimpleQueue[logging.LogRecord] = queue.SimpleQueue()
queued = QueueHandler(lines)
listener = QueueListener(lines, slow)
logger.addHandler(queued)
listener.start()
print(f"先进队列：事件循环最长停了 {asyncio.run(longest_pause()) * 1000:.0f} 毫秒")
listener.stop()  # 等队列里剩下的写完
print("停下之后队列里还剩", lines.qsize(), "条")
# endregion compare


# region which-side
class AddRequestId(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__.setdefault("seen", []).append(request_id.get())
        return True


class Show(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        print("入队时和写出时读到的编号：", record.__dict__["seen"])
        print(
            "exc_info：", record.exc_info, "，消息的行数：", len(record.getMessage().splitlines())
        )


show = Show()
queued.addFilter(AddRequestId())
show.addFilter(AddRequestId())
listener = QueueListener(lines, show)
listener.start()
request_id.set("req-7")
try:
    raise ValueError("无法解析")
except ValueError:
    logger.exception("工具失败")
listener.stop()
# endregion which-side
