"""打断的两种方式都要测。

macOS / Linux 的主线程用信号，Windows 和非主线程用 PyThreadState_SetAsyncExc。
"""

import threading
import time

import pytest

from lesson_kit._watchdog import Expired, interrupt_after


def spin() -> None:
    while True:
        pass


@pytest.mark.parametrize("use_signal", [True, False], ids=["signal", "async-exc"])
def test_interrupts_busy_loop(use_signal: bool) -> None:
    started = time.monotonic()
    with pytest.raises(Expired), interrupt_after(0.2, use_signal=use_signal):
        spin()
    assert time.monotonic() - started < 1.5


def test_signal_interrupts_blocking_sleep() -> None:
    started = time.monotonic()
    with pytest.raises(Expired), interrupt_after(0.2, use_signal=True):
        time.sleep(30)
    assert time.monotonic() - started < 1.5


@pytest.mark.parametrize("use_signal", [True, False], ids=["signal", "async-exc"])
def test_no_interrupt_after_block_finished(use_signal: bool) -> None:
    with interrupt_after(0.1, use_signal=use_signal):
        pass
    # 限时过去之后也不会再有迟到的打断
    deadline = time.monotonic() + 0.5
    while time.monotonic() < deadline:
        pass


def test_interrupts_other_thread_with_async_exc() -> None:
    caught: list[BaseException] = []

    def worker() -> None:
        try:
            with interrupt_after(0.2):
                spin()
        except Expired as error:
            caught.append(error)

    thread = threading.Thread(target=worker)
    thread.start()
    thread.join(3)
    assert not thread.is_alive() and len(caught) == 1


def test_bare_except_is_interrupted_again() -> None:
    attempts = 0
    with pytest.raises(Expired), interrupt_after(0.1, use_signal=False):
        while True:
            try:
                spin()
            except BaseException:  # 学习者代码里的裸 except
                attempts += 1
                if attempts > 1:
                    raise
    assert attempts == 2
