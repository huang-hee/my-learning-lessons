"""两个外部系统的客户端。都是只有同步接口的旧库，可以在多个线程里同时用。这个文件不用改。"""

import logging
import time
from collections.abc import Mapping
from threading import Lock
from typing import Protocol


class Directory(Protocol):
    """权限目录：一个人能读哪几个知识库。"""

    def libraries_of(self, user: str) -> frozenset[str]: ...


class Model(Protocol):
    """模型服务：给提示词，等它写完，拿回整段文字。"""

    def complete(self, prompt: str) -> str: ...


class ModelBusy(Exception):
    """供应商返回 429：同时进行的调用超过了合同约定的个数。"""


class SlowDirectory:
    def __init__(self, readable: Mapping[str, frozenset[str]], *, seconds: float) -> None:
        self._readable = readable
        self._seconds = seconds

    def libraries_of(self, user: str) -> frozenset[str]:
        started = time.monotonic()
        time.sleep(self._seconds)  # 等旧系统答复
        spent = (time.monotonic() - started) * 1000
        logging.getLogger("directory").info("done user=%s %.0fms", user, spent)
        return self._readable.get(user, frozenset())


class QuotaModel:
    """最多同时处理 quota 个调用，多出来的直接拒绝。问题里带「对比」的要写很久。"""

    def __init__(self, *, quota: int, seconds: float, long_seconds: float) -> None:
        self._quota = quota
        self._seconds = seconds
        self._long_seconds = long_seconds
        self._running = 0
        self._lock = Lock()
        self._log = logging.getLogger("model")

    def complete(self, prompt: str) -> str:
        with self._lock:
            if self._running >= self._quota:
                self._log.warning("429 refused running=%d quota=%d", self._running, self._quota)
                raise ModelBusy
            self._running += 1
            self._log.info("start running=%d", self._running)
        try:
            time.sleep(self._long_seconds if "对比" in prompt else self._seconds)
            return prompt.splitlines()[1]  # 教学用的模型：照抄排在最前面的条款
        finally:
            with self._lock:
                self._running -= 1
                self._log.info("end running=%d", self._running)
