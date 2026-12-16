import asyncio
from collections.abc import Iterator
from contextlib import contextmanager, suppress

from agent_core.store.events import RunEvent

SUBSCRIPTION_LIMIT = 1000
"""一个连接最多积压多少个还没发出去的事件。"""


class Subscription:
    """一个事件流连接的收件箱。

    容量有上限：客户端读得慢时，事件会在这里越积越多。满了就结束这个订阅，
    连接随之关闭，客户端带 Last-Event-ID 重连后从数据库补发，积压不会占满服务端的内存。
    """

    def __init__(self) -> None:
        self._queue: asyncio.Queue[RunEvent | None] = asyncio.Queue(maxsize=SUBSCRIPTION_LIMIT)
        self._closed = False

    def deliver(self, event: RunEvent) -> None:
        if self._closed:
            return
        try:
            self._queue.put_nowait(event)
        except asyncio.QueueFull:
            self.close()

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        # 放一个 None 唤醒正在等待的读取方；队列满时读取方不会在等，读完积压的事件自然会看到已关闭
        with suppress(asyncio.QueueFull):
            self._queue.put_nowait(None)

    async def next(self) -> RunEvent | None:
        """下一个事件；订阅已结束、积压的事件也读完了时返回 None。"""
        if self._closed and self._queue.empty():
            return None
        return await self._queue.get()


# region 事件总线
class EventBus:
    """进程内的发布订阅：每个任务一组订阅者，事件流连接订阅，事件写入数据库后发布。

    只负责「把刚写入的事件通知给在线的连接」，不保存事件；错过的事件由连接自己查库补发。
    所有方法都在事件循环的线程里调用，不需要锁。
    """

    def __init__(self) -> None:
        self._subscribers: dict[str, set[Subscription]] = {}
        self._closed = False

    @contextmanager
    def subscribe(self, run_id: str) -> Iterator[Subscription]:
        """with 块结束时（包括连接断开、生成器被取消）自动取消订阅，订阅者不会一直留在内存里。"""
        subscription = Subscription()
        if self._closed:
            subscription.close()
        subscribers = self._subscribers.setdefault(run_id, set())
        subscribers.add(subscription)
        try:
            yield subscription
        finally:
            subscribers.discard(subscription)
            # 只删自己这一组：这个任务可能已经有了新建的另一组订阅者，不能把它们删掉
            if not subscribers and self._subscribers.get(run_id) is subscribers:
                del self._subscribers[run_id]

    def publish(self, event: RunEvent) -> None:
        # 先复制一份：deliver 可能因为队列满而结束订阅，遍历时不改正在遍历的集合
        for subscription in list(self._subscribers.get(event.run_id, ())):
            subscription.deliver(event)

    def close(self) -> None:
        """退出时结束所有订阅：每个事件流发完已积压的事件后结束响应，之后的订阅立即结束。"""
        self._closed = True
        for subscribers in self._subscribers.values():
            for subscription in subscribers:
                subscription.close()

    def subscriber_count(self, run_id: str) -> int:
        return len(self._subscribers.get(run_id, ()))


# endregion 事件总线
