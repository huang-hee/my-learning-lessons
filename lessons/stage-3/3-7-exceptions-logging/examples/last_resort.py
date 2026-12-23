# region setup
import asyncio
import gc
import logging
import sys
import threading

logging.basicConfig(
    stream=sys.stdout, level=logging.INFO, format="%(levelname)s %(name)s | %(message)s"
)
logger = logging.getLogger("app")


def log_uncaught(kind, error, trace):
    logger.critical("主线程：%s", kind.__name__)


def log_thread(info):
    logger.error("线程 %s：%s", info.thread.name, info.exc_type.__name__)


sys.excepthook = log_uncaught
threading.excepthook = log_thread
# endregion setup


# region thread
def work() -> None:
    raise OSError("磁盘写满")


thread = threading.Thread(target=work, name="export")
thread.start()
thread.join()
print("主线程照常往下走")
# endregion thread


# region task
async def main() -> None:
    def handle(loop, context):
        # 只有 message 一定有，其余的键都可能缺
        future = context.get("future")
        error = context.get("exception")
        name = future.get_name() if isinstance(future, asyncio.Task) else "-"
        logger.error("任务 %s：%s", name, type(error).__name__ if error else context["message"])

    asyncio.get_running_loop().set_exception_handler(handle)

    async def refresh() -> None:
        raise ConnectionError("缓存服务断开")

    task = asyncio.create_task(refresh(), name="refresh")
    await asyncio.sleep(0.01)
    print("任务已经失败：", task.done(), "，还没有任何日志")
    del task
    gc.collect()


asyncio.run(main())
# endregion task

# region main
raise RuntimeError("启动失败")
# endregion main
