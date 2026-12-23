import json
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
from threading import Barrier, BrokenBarrierError, Event, Lock, Thread, current_thread
from traceback import extract_tb
from types import ModuleType, TracebackType
from typing import Any, NamedTuple, cast

import pytest
from lesson_kit import assert_equal, call_within, explain, run_python, target_dir

WAIT = 5.0
# 探针要先后起好几个 spawn 子进程，每个都重新导入（判题时还要重新编译）全部模块。
# 机器繁忙时启动会慢很多倍，这里只用来发现卡死，不检验快慢。
# 比 pyproject.toml 里 pytest-timeout 的兜底时限短，超时时能给出说明
PROBE_WAIT = 45.0
CRASH_WAIT = 20.0


def reject_surprise(results: list[Any] | None, *, failing: tuple[int, ...] = ()) -> None:
    """不该失败的项却带着 error：直接指出是什么异常、出在学习者代码的哪一行。"""
    assert results is not None, explain(
        "run_io 要返回每一项的结果",
        expected="BatchResult 列表",
        actual="返回了 None，可能漏写了 return（_collect 里的也算）",
    )
    target = target_dir().resolve()
    for index, result in enumerate(results):
        if result.error is None:
            continue
        assert isinstance(result.error, BaseException), explain(
            f"第 {index} 项的 error 要放异常对象本身，调用方才能按类型判断",
            expected="异常对象",
            actual=f"{type(result.error).__name__}: {result.error}",
        )
        if index in failing:
            continue
        # 任务是判题里的局部函数，线程能直接调用，要打包送去别的进程时才会失败
        assert "pickle" not in f"{type(result.error).__name__} {result.error}".lower(), explain(
            "run_io 的任务在等 I/O，要用线程池，不能用进程池",
            expected="任务在同一进程的工作线程里执行",
            actual="任务要打包传给别的进程，打包失败了",
        )
        frames = extract_tb(result.error.__traceback__)
        mine = [frame for frame in frames if Path(frame.filename).resolve().is_relative_to(target)]
        place = f"{Path(mine[-1].filename).name} 第 {mine[-1].lineno} 行，" if mine else ""
        raise AssertionError(
            explain(
                f"第 {index} 项的任务正常，它的 error 却不是空的",
                expected="error 是 None",
                actual=f"{place}{type(result.error).__name__}: {result.error}",
            )
        )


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
    reject_surprise(results)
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
        reject_surprise(results)
        workers = {result.value for result in results}
        return len(results), len(workers), caller in workers

    for cap in (1, 2):
        ready_pool_sizes.clear()
        length, workers, used_caller = call_within(partial(observe, cap), seconds=WAIT)
        assert_equal(f"上限为 {cap} 时，16 项各有一条结果", expected=16, actual=length)
        assert not used_caller, explain(
            "任务应该在线程池的工作线程里执行，不能占用调用 run_io 的线程",
            expected="都在工作线程里执行",
            actual="有任务在调用线程里执行",
        )
        assert workers <= cap, explain(
            f"max_workers={cap} 时，工作线程应复用，不能每项新开一个",
            expected=f"执行过任务的线程不超过 {cap} 个",
            actual=f"用了 {workers} 个线程",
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
    reject_surprise(results)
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
    reject_surprise(results, failing=(1,))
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
    met: list[Any]


def run_probe(*args: str, timeout: float, stuck: str) -> dict[str, Any]:
    """在独立进程里调用 run_cpu；子进程和它起的工作进程，判完都会被结束。"""
    probe = Path(__file__).with_name("cpu_probe.py")
    try:
        result = run_python(
            [str(probe), *args], timeout=timeout, env={"LESSON_TARGET": str(target_dir())}
        )
    except AssertionError:
        raise AssertionError(
            explain(stuck, expected=f"{timeout:g} 秒内返回", actual="一直没有返回")
        ) from None
    if result.returncode:
        output = result.stdout.splitlines()
        try:
            detail = json.loads(output[-1])["failure"]
        except (IndexError, KeyError, TypeError, json.JSONDecodeError):
            stderr = result.stderr.strip().splitlines()
            detail = stderr[-1] if stderr else "标准错误没有内容"
        raise AssertionError(
            explain("调用 run_cpu 处理一批正常的任务时出错", expected="返回这批结果", actual=detail)
        )
    return cast("dict[str, Any]", json.loads(result.stdout.splitlines()[-1]))


class CpuProbe:
    """三条要求共用一次运行；出错时每条都给出同一段说明。"""

    def __init__(self) -> None:
        self._outcome: CpuReport | AssertionError | None = None

    def report(self) -> CpuReport:
        if self._outcome is None:
            try:
                data = run_probe(
                    timeout=PROBE_WAIT, stuck="run_cpu 一直没有返回，可能有任务或收尾卡住了"
                )
                one, two = CpuBatch(**data["one"]), CpuBatch(**data["two"])
                self._outcome = CpuReport(data["parent_pid"], one, two, data["met"])
            except AssertionError as error:
                self._outcome = error
        if isinstance(self._outcome, AssertionError):
            raise self._outcome
        return self._outcome


@pytest.fixture(scope="session")
def cpu_probe() -> CpuProbe:
    return CpuProbe()


def test_cpu_spawn(cpu_probe: CpuProbe) -> None:
    """计算任务用 spawn 在调用进程以外执行。"""
    cpu_report = cpu_probe.report()
    locations = {
        (value[0], value[1])
        for batch in (cpu_report.one, cpu_report.two)
        for _, _, value, _ in batch.rows
        if value is not None
    }
    places = {
        "调用进程" if pid == cpu_report.parent_pid else f"用 {method} 启动的工作进程"
        for pid, method in locations
    }
    assert places == {"用 spawn 启动的工作进程"}, explain(
        "工作函数应在 spawn 启动的工作进程里执行，不能在调用进程或它的线程里执行",
        expected="用 spawn 启动的工作进程",
        actual="、".join(sorted(places)) or "没有一项成功执行",
    )


def test_cpu_results(cpu_probe: CpuProbe) -> None:
    """进程池能用满、也不超过工作进程上限，并按原顺序保留每项成功或失败。"""
    cpu_report = cpu_probe.report()
    for cap, batch in ((1, cpu_report.one), (2, cpu_report.two)):
        used_children = batch.worker_pids() - {cpu_report.parent_pid}
        peak = max(batch.peak_workers, len(used_children))
        assert 0 < peak <= cap, explain(
            f"max_workers={cap} 时，run_cpu 要按传入的上限使用工作进程",
            expected=f"工作进程至少 1 个，最多 {cap} 个",
            actual=f"观察到 {peak} 个工作进程",
        )

    assert cpu_report.met == [True, True], explain(
        "max_workers=2 时，两个任务各等对方开始，要同时执行才都等得到；"
        "可能只开了一个工作进程，或者提交后马上等结果",
        expected="两个任务都等到了对方",
        actual=f"等到对方的有 {cpu_report.met.count(True)} 个",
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


def test_cpu_shutdown(cpu_probe: CpuProbe) -> None:
    """进程池返回前结束这批任务的工作进程。"""
    cpu_report = cpu_probe.report()
    workers = cpu_report.one.worker_pids() | cpu_report.two.worker_pids()
    assert workers - {cpu_report.parent_pid}, explain(
        "先要有工作进程执行过任务，才谈得上收尾",
        expected="任务在工作进程里执行",
        actual="任务都在调用进程里执行",
    )
    left = set(cpu_report.one.children) | set(cpu_report.two.children)
    assert not left, explain(
        "run_cpu 返回时，处理这批任务的工作进程都应该已经退出",
        expected="没有剩下的工作进程",
        actual=f"还有 {len(left)} 个工作进程没退出",
    )


def test_cpu_crash() -> None:
    """工作进程意外退出时，run_cpu 抛出 BrokenProcessPool，不把它记成每一项的失败。"""
    report = run_probe(
        "crash",
        timeout=CRASH_WAIT,
        stuck="一个工作进程中途退出后，run_cpu 一直没有返回，可能在等一个不会再来的结果",
    )
    assert report["outcome"] == "BrokenProcessPool", explain(
        "4 项里的第 2 项让工作进程直接退出，整个池已经不能用，要让调用方知道",
        expected="抛出 BrokenProcessPool",
        actual=report["outcome"],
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
                    explain(
                        "第一笔加到一半时，等第二笔来更新",
                        expected="第二笔来申请锁，或者先写回",
                        actual=f"{WAIT:g} 秒内没有来"
                        + (
                            ""
                            if lock.owners
                            else "；传给计数器的 lock 也没有人拿过，可能加锁用的是自己新建的另一把"
                        ),
                    )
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
                explain(
                    "等第一笔调用 add",
                    expected="开始更新或已经返回",
                    actual=f"{WAIT:g} 秒内没有开始",
                )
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
    assert both_used_lock, explain(
        "两笔更新都应使用传给计数器的那一把锁",
        expected="两个线程都拿过这把锁",
        actual="至少有一个线程没拿过",
    )

    def without_argument() -> int:
        own = batch.UsageMeter()
        own.add(2)
        own.add(3)
        return cast("int", own.total)

    assert_equal(
        "不传 lock 时，计数器自己创建锁，照常累加",
        expected=5,
        actual=call_within(without_argument, seconds=WAIT),
    )
