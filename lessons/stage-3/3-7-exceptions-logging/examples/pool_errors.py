"""线程池里的任务出错，没有人取结果时什么都不输出。两种接法。"""

import logging
import sys
import traceback
from concurrent.futures import Future, ThreadPoolExecutor

logging.basicConfig(stream=sys.stdout, format="%(levelname)s %(name)s | %(message)s")
logger = logging.getLogger("app")


# region silent
def export(name: str) -> str:
    if name == "b":
        raise OSError("磁盘写满")
    return f"{name}.csv"


with ThreadPoolExecutor() as pool:
    pool.submit(export, "b")
print("① 没取结果：程序正常往下走，没有任何输出")
# endregion silent


# region callback
def log_failure(future: Future[str]) -> None:
    if future.cancelled():
        return
    if error := future.exception():
        last = traceback.extract_tb(error.__traceback__)[-1]
        logger.error("线程池：%s，%s 第 %d 行", type(error).__name__, last.name, last.lineno)


print("② add_done_callback")
with ThreadPoolExecutor() as pool:
    pool.submit(export, "b").add_done_callback(log_failure)
# endregion callback


# region results
print("③ 统一取结果")
with ThreadPoolExecutor() as pool:
    futures = {name: pool.submit(export, name) for name in ["a", "b", "c"]}
for name, future in futures.items():
    try:
        print(name, future.result())
    except OSError as error:
        logger.error("导出 %s 失败：%s", name, type(error).__name__)
# endregion results
