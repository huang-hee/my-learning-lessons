import json
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
from threading import Barrier, BrokenBarrierError, Event, Lock, Thread, current_thread
from types import ModuleType, TracebackType
from typing import Any, NamedTuple, cast

import pytest
from lesson_kit import assert_equal, call_within, explain, run_python, target_dir

WAIT = 5.0


def test_io_overlap(batch: ModuleType) -> None:
    """两个 I/O 任务能同时在等待。"""
    meeting = Barrier(2, timeout=WAIT)

    def exercise() -> list[Any]:
        caller = current_thread()

        def work(item: str) -> str:
            if current_thread() is caller:
                return "在调用线程直接运行"
            try:
                meeting.wait()
            except BrokenBarrierError:
                return "第二项没能同时进入"
            return item

        return cast("list[Any]", batch.run_io(("a", "b"), work, max_workers=2))

    results = call_within(exercise, seconds=WAIT + 2)
    assert_equal(
        "两项都到达同步点才能继续，先提交两个任务再等各自的结果",
        expected=["a", "b"],
        actual=[result.value for result in results],
    )


def test_io_limit(batch: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    """线程池遵守传入的工作线程上限。"""
    ready_pool_sizes: list[int | None] = []
    make_pool = ThreadPoolExecutor.__init__

    def observe_pool(
        pool: ThreadPoolExecutor, max_workers: int | None = None, *args: Any, **kwargs: Any
    ) -> None:
        ready_pool_sizes.append(max_workers)
        make_pool(pool, max_workers, *args, **kwargs)

    monkeypatch.setattr(ThreadPoolExecutor, "__init__", observe_pool)

    def worker(_: int) -> object:
        return current_thread()

    def observe(cap: int) -> tuple[int, int, bool]:
        caller = current_thread()
        results = batch.run_io(tuple(range(16)), worker, max_workers=cap)
        workers = {result.value for result in results}
        return len(results), len(workers), caller in workers

    for cap in (1, 2):
        ready_pool_sizes.clear()
        length, workers, used_caller = call_within(partial(observe, cap), seconds=WAIT)
        assert_equal(
            f"上限为 {cap} 时，工作线程应复用，且不能占用调用线程",
            expected=(16, True, False),
            actual=(length, 0 < workers <= cap, used_caller),
        )
        too_large = [size for size in ready_pool_sizes if size is None or size > cap]
        assert_equal(
            f"上限为 {cap} 时，线程池不能预备启动更多工作线程",
            expected=[],
            actual=too_large,
        )


def test_io_order(batch: ModuleType) -> None:
    """线程任务按原输入顺序返回，重复输入各有一条结果。"""
    items = [["z"], ["abc"], ["z"]]
    called: list[str] = []
    lock = Lock()

    def size(item: list[str]) -> int:
        with lock:
            called.append(item[0])
        return len(item[0])

    results = call_within(lambda: batch.run_io(items, size, max_workers=2), seconds=WAIT)
    assert_equal(
        "每条结果保留原位置、不可哈希的输入和返回值",
        expected=[(0, ["z"], 1), (1, ["abc"], 3), (2, ["z"], 1)],
        actual=[(result.index, result.item, result.value) for result in results],
    )
    assert_equal(
        "重复的输入也要各执行一次，不能重用上次的结果",
        expected=["abc", "z", "z"],
        actual=sorted(called),
    )
    assert_equal(
        "空输入不应产生结果",
        expected=[],
        actual=call_within(lambda: batch.run_io([], len, max_workers=2), seconds=WAIT),
    )

    def exercise() -> list[str]:
        caller = current_thread()
        fast_slot_reused = Event()

        def work(item: str) -> str:
            if item == "慢" and current_thread() is not caller:
                fast_slot_reused.wait(WAIT)
            if item == "放行":
                fast_slot_reused.set()
            return item

        # 两个工作线程。慢任务占住一个，另一线程跑完「快」才有空跑「放行」。
        ordered = batch.run_io(("慢", "快", "放行"), work, max_workers=2)
        return [result.value for result in ordered]

    assert_equal(
        "先完成的快任务仍要放在原输入位置",
        expected=["慢", "快", "放行"],
        actual=call_within(exercise, seconds=WAIT + 2),
    )


def test_io_failure(batch: ModuleType) -> None:
    """线程任务失败时保留出错的位置、输入和异常，也保留成功结果。"""
    results = call_within(lambda: batch.run_io(("2", "bad", "0"), int, max_workers=2), seconds=WAIT)
    assert_equal(
        "一个任务异常只影响它那条结果，前后的成功结果仍要返回",
        expected=[(0, "2", 2, None), (1, "bad", None, ValueError), (2, "0", 0, None)],
        actual=[
            (result.index, result.item, result.value, type(result.error) if result.error else None)
            for result in results
        ],
    )


type CpuRow = tuple[int, list[int], list[Any] | None, list[str] | None]


class CpuBatch(NamedTuple):
    children: list[int]
    peak_workers: int
    rows: list[CpuRow]

    def worker_pids(self) -> set[int]:
        return {value[0] for _, _, value, _ in self.rows if value is not None}


class CpuReport(NamedTuple):
    parent_pid: int
    one: CpuBatch
    two: CpuBatch


@pytest.fixture(scope="session")
def cpu_report() -> CpuReport:
    probe = Path(__file__).with_name("cpu_probe.py")
    result = run_python([str(probe)], timeout=WAIT, env={"LESSON_TARGET": str(target_dir())})
    if result.returncode:
        output = result.stdout.splitlines()
        try:
            detail = json.loads(output[-1])["failure"]
        except (IndexError, KeyError, TypeError, json.JSONDecodeError):
            detail = (
                result.stderr.strip().splitlines()[-1]
                if result.stderr.strip()
                else (f"退出码 {result.returncode}")
            )
        assert_equal("独立进程调用 run_cpu 时失败", expected="正常返回本批结果", actual=detail)
    data = json.loads(result.stdout.splitlines()[-1])
    return CpuReport(data["parent_pid"], CpuBatch(**data["one"]), CpuBatch(**data["two"]))


def test_cpu_spawn(cpu_report: CpuReport) -> None:
    """计算任务用 spawn 在调用进程以外执行。"""
    locations = {
        (value[0], value[1])
        for batch in (cpu_report.one, cpu_report.two)
        for _, _, value, _ in batch.rows
        if value is not None
    }
    assert_equal(
        "工作函数应在新的 spawn 子进程中运行，不能在调用进程或其线程执行",
        expected={(True, "spawn")},
        actual={(pid != cpu_report.parent_pid, method) for pid, method in locations},
    )


def test_cpu_results(cpu_report: CpuReport) -> None:
    """进程池遵守工作进程上限，并按原顺序保留每项成功或失败。"""
    for cap, batch in ((1, cpu_report.one), (2, cpu_report.two)):
        used_children = batch.worker_pids() - {cpu_report.parent_pid}
        peak = max(batch.peak_workers, len(used_children))
        if not 0 < peak <= cap:
            raise AssertionError(
                explain(
                    "run_cpu 要按传入的上限使用工作进程",
                    expected=f"工作进程数在 1 到 {cap} 之间",
                    actual=f"观察到 {peak} 个工作进程",
                )
            )

    assert_equal(
        "失败项要带上位置、输入和原异常类型，后续的成功项也要返回",
        expected=[
            (0, [4], 16, None),
            (1, [-2], None, ["ValueError", "负数输入 -2"]),
            (2, [1], 1, None),
            (3, [4], 16, None),
        ],
        actual=[
            (index, item, value[2] if value is not None else None, error)
            for index, item, value, error in cpu_report.one.rows
        ],
    )
    assert_equal(
        "相同的计算输入也要再次运行，不能重用此前的结果",
        expected=2,
        actual=len(
            {
                (value[0], value[3])
                for _, item, value, _ in cpu_report.one.rows
                if item == [4] and value is not None
            }
        ),
    )


def test_cpu_shutdown(cpu_report: CpuReport) -> None:
    """进程池返回前结束这批任务的工作进程。"""
    workers = cpu_report.one.worker_pids() | cpu_report.two.worker_pids()
    assert_equal(
        "收尾检查必须先观察到实际工作过的子进程",
        expected=True,
        actual=bool(workers - {cpu_report.parent_pid}),
    )
    assert_equal(
        "run_cpu 返回时，实际处理这批任务的子进程都已退出",
        expected=[],
        actual=sorted(set(cpu_report.one.children) | set(cpu_report.two.children)),
    )


class ObservedLock:
    """真正互斥，另给测试一个「第二个线程已来申请锁」的信号。"""

    def __init__(self, paused: Event, ready: Event) -> None:
        self._lock = Lock()
        self._paused = paused
        self._ready = ready
        self.owners: set[Thread] = set()

    def __enter__(self) -> None:
        if self._paused.is_set():
            self._ready.set()
        self._lock.acquire()
        self.owners.add(current_thread())

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self._lock.release()


def test_meter(batch: ModuleType) -> None:
    """两个线程交错更新用量时，两笔增量都进入总数。"""
    competing = Barrier(2, timeout=WAIT)
    paused = Event()
    ready = Event()
    allow_second = Event()
    lock = ObservedLock(paused, ready)
    meter = batch.UsageMeter(lock=lock)

    class PausingAmount(int):
        def __int__(self) -> int:
            paused.set()
            allow_second.set()
            if not ready.wait(WAIT):
                raise AssertionError(
                    explain("加法等待第二笔更新", expected="第二笔进入", actual="一直未进入")
                )
            return super().__int__()

        def __radd__(self, previous: int) -> int:
            return previous + int(self)

    def first() -> Thread:
        competing.wait()
        try:
            meter.add(PausingAmount(5))
        finally:
            # 有的整数转换会直接得到普通整数，跳过测试子类的算术钩子。
            allow_second.set()
        return current_thread()

    def second() -> Thread:
        competing.wait()
        if not allow_second.wait(WAIT):
            raise AssertionError(
                explain("等待第一笔进入更新", expected="已开始更新", actual="未进入更新")
            )
        try:
            meter.add(3)
        finally:
            # 若没用同一把锁，第二笔先写回，第一笔才从旧值继续。
            ready.set()
        return current_thread()

    def exercise() -> tuple[int, bool]:
        with ThreadPoolExecutor(max_workers=2) as pool:
            a = pool.submit(first)
            b = pool.submit(second)
            both_used_lock = {a.result(), b.result()} <= lock.owners
        return cast("int", meter.total), both_used_lock

    total, both_used_lock = call_within(exercise, seconds=WAIT + 2)
    assert_equal(
        "同一把锁要覆盖读取、加法、写回，不能让另一笔更新插进来",
        expected=8,
        actual=total,
    )
    assert_equal(
        "两笔更新都应使用给计数器的那一把锁",
        expected=True,
        actual=both_used_lock,
    )
