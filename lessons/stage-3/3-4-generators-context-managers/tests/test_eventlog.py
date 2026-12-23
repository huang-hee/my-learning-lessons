"""3.4 判题：流式读取 JSONL 日志。每个测试的 docstring 第一行就是判题输出里的要求。

内存用 tracemalloc 量：它只统计 Python 分配的对象，不受操作系统、内存分配器和机器快慢影响，
线上、本机量出来的数字基本一致。流式读法的峰值不到 0.2 MB，整个读进来要一百多 MB，上限取 4 MB。
"""

import builtins
import gc
import io
import itertools
import os
import traceback
import tracemalloc
from collections.abc import Callable, Iterator
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import Any, NoReturn

import pytest
from conftest import BIG_LINES
from lesson_kit import assert_no_raise, assert_raises, call_within, explain

LIMIT = 3  # 小数据的调用都是瞬间完成；卡住时 3 秒内给出说明
BIG_LIMIT = 15  # 读完大日志本机约 0.2 秒，线上慢几倍也够
MEMORY_LIMIT_MB = 4

WHOLE_FILE_NOTE = (
    "整个文件被读进了内存：file.read()、readlines() 或 list(...) 会把所有内容一次装进来。"
    "用 for line in file 一行一行读，每解析出一个事件就 yield 出去"
)


def fail(note: str, *, expected: object, actual: object) -> NoReturn:
    raise AssertionError(explain(note, expected=expected, actual=actual)) from None


def write_lines(path: Path, text: str) -> Path:
    # newline="" 原样写入，测试数据里的 \r\n 不被改写
    with open(path, "w", encoding="utf-8", newline="") as file:
        file.write(text)
    return path


def bad_line_recorder() -> tuple[list[tuple[int, str]], Callable[[int, str], None]]:
    """记下 on_bad_line 收到的内容；第二个参数不是字符串时直接说明。"""
    bad: list[tuple[int, str]] = []

    def on_bad_line(number: int, text: str) -> None:
        if not isinstance(text, str):
            fail(
                "on_bad_line 的第二个参数是这一行的文字（str）。按字节读的行要先解码，"
                '坏字节可以用 raw.decode("utf-8", errors="replace") 换成占位符',
                expected="on_bad_line(行号, str)",
                actual=f"第二个参数是 {type(text).__name__}：{text!r}",
            )
        bad.append((number, text))

    return bad, on_bad_line


def peak_mb(call: Callable[[], Any], seconds: float) -> tuple[Any, float]:
    """在 seconds 秒内调用 call，返回结果和期间 Python 分配的内存峰值（MB）。"""
    gc.collect()
    tracemalloc.start()
    try:
        tracemalloc.reset_peak()
        result = call_within(call, seconds=seconds)
        return result, tracemalloc.get_traced_memory()[1] / 1024 / 1024
    finally:
        tracemalloc.stop()


def open_files(path: Path) -> list[object]:
    """进程里还开着、指向 path 的文件对象。"""
    gc.collect()
    target = os.fspath(path)
    found: list[object] = []
    for obj in gc.get_objects():
        if isinstance(obj, io.IOBase) and not obj.closed:
            name = getattr(obj, "name", None)
            if isinstance(name, (str, os.PathLike)) and os.fspath(name) == target:
                found.append(obj)
    return found


def patch_file_operations(
    patch: pytest.MonkeyPatch,
    eventlog: ModuleType,
    *operations: tuple[ModuleType, str, Callable[..., Any]],
) -> None:
    """观察文件操作，同时覆盖被测模块直接导入并保存在顶层的函数。"""
    replacements = {
        id(getattr(module, name)): replacement for module, name, replacement in operations
    }
    for module, name, replacement in operations:
        patch.setattr(module, name, replacement)
    for name, value in vars(eventlog).items():
        imported = replacements.get(id(value))
        if imported is not None:
            patch.setattr(eventlog, name, imported)


@dataclass
class LogRead:
    fd: int
    duplicate: int
    start: int
    read_before_seek: int = 0

    def position(self) -> int:
        return os.lseek(self.duplicate, 0, os.SEEK_CUR)

    def bytes_read(self) -> int:
        return self.read_before_seek + max(0, self.position() - self.start)


@contextmanager
def track_log_reads(
    path: Path, eventlog: ModuleType, monkeypatch: pytest.MonkeyPatch
) -> Iterator[list[LogRead]]:
    """用共享读取位置的描述符副本记录读量，保留关闭前和 seek 前读过的字节。"""
    target = path.stat()
    reads: list[LogRead] = []
    # 一直引用着打开过的文件对象：没有显式关闭的文件不会因为对象被回收而碰巧关上
    held: list[Any] = []
    original_open = builtins.open
    original_os_open = os.open

    def remember(fd: int) -> bool:
        if not os.path.samestat(os.fstat(fd), target):
            return False
        start = os.lseek(fd, 0, os.SEEK_CUR)
        reads.append(LogRead(fd, os.dup(fd), start))
        return True

    def open_file(*args: Any, **kwargs: Any) -> Any:
        file = original_open(*args, **kwargs)
        fd = file.fileno()
        if not remember(fd):
            return file

        held.append(file)
        tracked = [read for read in reads if read.fd == fd]
        original_seek: Callable[..., int] = file.seek

        def seek(*args: Any, **kwargs: Any) -> int:
            amounts = [read.bytes_read() for read in tracked]
            result = original_seek(*args, **kwargs)
            for read, amount in zip(tracked, amounts, strict=True):
                read.read_before_seek = amount
                read.start = read.position()
            return result

        file.seek = seek
        return file

    def open_fd(*args: Any, **kwargs: Any) -> int:
        fd = original_os_open(*args, **kwargs)
        remember(fd)
        return fd

    try:
        with monkeypatch.context() as patch:
            patch_file_operations(
                patch,
                eventlog,
                (builtins, "open", open_file),
                (io, "open", open_file),  # Path.open 和 os.fdopen 也走 io.open
                (os, "open", open_fd),
            )
            yield reads
    finally:
        for read in reads:
            os.close(read.duplicate)
        for file in held:
            file.close()


def still_reads_log(fd: int, target: os.stat_result) -> bool:
    try:
        return os.path.samestat(os.fstat(fd), target)
    except OSError:
        return False


# ---- read_events ----


def test_reads_events(eventlog: ModuleType, workdir: Path) -> None:
    """read_events 逐行产出 JSON 对象，跳过空行"""
    path = write_lines(
        workdir / "events.jsonl",
        '{"seq": 1, "type": "start"}\n'
        "\n"
        '{"seq": 2, "type": "token", "text": "你好"}\r\n'
        "   \n"
        '{"seq": 3, "type": "end"}',  # 最后一行没有换行
    )
    bad, on_bad_line = bad_line_recorder()
    events = call_within(lambda: list(eventlog.read_events(path, on_bad_line)), seconds=LIMIT)
    expected = [
        {"seq": 1, "type": "start"},
        {"seq": 2, "type": "token", "text": "你好"},
        {"seq": 3, "type": "end"},
    ]
    if events != expected or bad:
        fail(
            "5 行里有 3 行事件、1 个空行、1 个只有空格的行；"
            "第 3 行以 \\r\\n 结尾，最后一行没有换行。空行跳过，不算坏行",
            expected=f"产出 {expected}，on_bad_line 没被调用",
            actual=f"产出 {events}，on_bad_line 收到 {bad}",
        )


def test_bad_lines(eventlog: ModuleType, workdir: Path) -> None:
    """坏行（包括字节不全的）连同行号交给 on_bad_line，后面的行照常读"""
    path = write_lines(
        workdir / "events.jsonl",
        '{"seq": 1}\n'  # 第 1 行
        "not json\n"  # 第 2 行：不是 JSON
        "\n"  # 第 3 行：空行，跳过，但也算一行
        '{"seq": 2, "text": "第一段 第二段"}\n'  # 第 4 行：字符串里有 U+2028（行分隔符）
        "[1, 2]\n"  # 第 5 行：是 JSON，但不是对象
        '{"seq": 3\n'  # 第 6 行：写了一半
        '{"seq": 4}\n',  # 第 7 行
    )
    bad, on_bad_line = bad_line_recorder()
    events = call_within(lambda: list(eventlog.read_events(path, on_bad_line)), seconds=LIMIT)
    seqs = [event.get("seq") for event in events if isinstance(event, dict)]
    expected_bad = [(2, "not json"), (5, "[1, 2]"), (6, '{"seq": 3')]
    if any("第一段" in text or "第二段" in text for _, text in bad):
        fail(
            "第 4 行的 JSON 字符串里有 U+2028（行分隔符）。它不是换行，"
            "str.splitlines() 却会在这里断开，把一行切成两行，后面的行号也都错了。"
            "用 for line in file 读：遍历文件对象不会在这里断开",
            expected=f"on_bad_line 收到 {expected_bad}",
            actual=f"on_bad_line 收到 {bad}",
        )
    if [number for number, _ in bad] == [number - 1 for number, _ in expected_bad]:
        fail(
            "行号从 1 开始：enumerate(file, start=1)",
            expected=f"on_bad_line 收到 {expected_bad}",
            actual=f"on_bad_line 收到 {bad}",
        )
    if [(number, text.rstrip("\r\n")) for number, text in bad] != expected_bad:
        fail(
            "坏行要连同行号交给 on_bad_line：不是 JSON、是 JSON 但不是对象、只写了一半，都算坏行。"
            "行号是文件里的第几行，空行也要数进去：先 enumerate 再跳过空行",
            expected=f"on_bad_line 收到 {expected_bad}",
            actual=f"on_bad_line 收到 {bad}",
        )
    if seqs != [1, 2, 4]:
        fail(
            "坏行交给 on_bad_line 之后接着读后面的行，好的行照常产出",
            expected="产出 seq 为 [1, 2, 4] 的三个事件",
            actual=f"产出的 seq 是 {seqs}",
        )

    # 写到一半断电：第 2 行停在「半」的第二个字节；第 3 行 JSON 完整，只是「好」缺一个字节
    whole = '{"seq": 2, "text": "写到一半"}'.encode()
    damaged = '{"seq": 3, "text": "你好"}'.encode().replace("好".encode(), "好".encode()[:2])
    truncated = workdir / "truncated.jsonl"
    truncated.write_bytes(
        b'{"seq": 1}\n'
        + whole[: whole.index("半".encode()) + 2]
        + b"\n"
        + damaged
        + b'\n{"seq": 4}\n'
    )
    bad, on_bad_line = bad_line_recorder()
    note = (
        "日志写到一半断电，第 2、3 行都有汉字只剩两个字节。它们也是坏行："
        "交给 on_bad_line，第 1、4 行照常产出。按文本方式读，解码在读文件那一步就失败了，"
        '整个循环跟着停下；用 open(path, "rb") 按字节读，一行一行解码'
    )
    events = assert_no_raise(
        lambda: list(eventlog.read_events(truncated, on_bad_line)), note=note, seconds=LIMIT
    )
    events = [event for event in events if isinstance(event, dict)]
    seqs = [event.get("seq") for event in events]
    numbers = [number for number, _ in bad]
    if 3 in seqs:
        text = events[seqs.index(3)].get("text")
        fail(
            "第 3 行有坏字节，应当算坏行，实际被当成好行读进来了：它的 JSON 是完整的，"
            '用 errors="replace" 或 errors="ignore" 解码不会报错，改坏的文字就混进了数据。'
            "解析之前按默认方式严格解码，只在交给 on_bad_line 时才换成占位符",
            expected="产出的 seq 是 [1, 4]，第 3 行交给 on_bad_line",
            actual=f"产出的 seq 是 {seqs}，第 3 行的 text 成了 {text!r}（原来是 '你好'）",
        )
    if seqs != [1, 4] or numbers != [2, 3] or not bad[0][1].startswith('{"seq": 2'):
        fail(
            note,
            expected="产出的 seq 是 [1, 4]，on_bad_line 收到第 2、3 行和它们剩下的文字",
            actual=f"产出的 seq 是 {seqs}，on_bad_line 收到 {bad}",
        )


def test_memory(eventlog: ModuleType, big_log: Path) -> None:
    """读完约 32 MB 的日志，内存峰值不超过 4 MB"""
    bad, on_bad_line = bad_line_recorder()

    def count() -> int:
        return sum(1 for _ in eventlog.read_events(big_log, on_bad_line))

    total, peak = peak_mb(count, BIG_LIMIT)
    if total != BIG_LINES or bad:
        fail(
            f"大日志一共 {BIG_LINES} 行，每行都是正确的事件",
            expected=f"产出 {BIG_LINES} 个事件，没有坏行",
            actual=f"产出 {total} 个事件，坏行 {len(bad)} 个",
        )
    if peak > MEMORY_LIMIT_MB:
        fail(
            WHOLE_FILE_NOTE,
            expected=f"一边读一边产出，内存峰值不超过 {MEMORY_LIMIT_MB} MB",
            actual=f"读完这个 32 MB 的文件，内存峰值 {peak:.0f} MB",
        )


def test_early_stop(eventlog: ModuleType, big_log: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """只取前 10 条时只读文件开头，提前停下调用 close() 后文件立即关掉"""

    def take_ten() -> tuple[Any, list[Any]]:
        events = eventlog.read_events(big_log, lambda number, text: None)
        iterator = iter(events)
        return events, [next(iterator) for _ in range(10)]

    target = big_log.stat()
    with track_log_reads(big_log, eventlog, monkeypatch) as reads:
        (events, first), peak = peak_mb(take_ten, LIMIT)
        # 即使学习者已经关了原描述符，副本也保留着操作系统的读取位置。
        read_bytes = max((read.bytes_read() for read in reads), default=0)
        close = getattr(events, "close", None)
        if close is not None:
            call_within(close, seconds=LIMIT)
        still_open = any(still_reads_log(read.fd, target) for read in reads)

    seqs = [event.get("seq") for event in first]
    if seqs != list(range(10)):
        fail("取到的应该是文件开头的 10 个事件", expected=list(range(10)), actual=seqs)
    if peak > MEMORY_LIMIT_MB:
        fail(
            WHOLE_FILE_NOTE,
            expected=f"只取 10 条时只读开头一小段，内存峰值不超过 {MEMORY_LIMIT_MB} MB",
            actual=f"只取 10 条，内存峰值就到了 {peak:.0f} MB",
        )
    # 给文件缓冲和按块解析留余量，检查有没有先低内存扫描整份文件。
    if read_bytes > target.st_size // 4:
        fail(
            "只取前 10 条时，读入的字节已经远超过这 10 条的大小。"
            "产出这 10 条只需要读开头一小段，不用先扫描整份文件",
            expected="只读文件开头，允许文件缓冲多读一小段",
            actual=f"已读入 {read_bytes:,} 字节（文件共 {target.st_size:,} 字节）",
        )
    if close is None:
        fail(
            "调用方提前停下时要能调用 close() 收尾，例如返回一个用 yield 写的生成器",
            expected="返回的对象有 close() 方法",
            actual=f"返回的是 {type(events).__name__}，没有 close()",
        )
    if still_open or open_files(big_log):
        fail(
            "调用方取了 10 条就 close() 了生成器，文件却还开着：用 with open(...) 打开文件，"
            "把 for 循环和 yield 写在 with 块里面，生成器被关闭时 with 会关掉文件。"
            "等文件对象被回收时顺带关上不算：别处还引用着它，文件就一直开着",
            expected="close() 之后文件已关闭",
            actual="close() 之后还有描述符指向日志文件",
        )


# ---- batched ----


def as_tuples(batches: object) -> list[tuple[object, ...]]:
    return [tuple(batch) for batch in itertools.islice(batches, 10)]  # type: ignore[call-overload]


def test_batched_bounds(eventlog: ModuleType) -> None:
    """batched 按 size 分批，最后一批可以不满；size 小于 1 时调用就报错"""
    cases: list[tuple[str, Callable[[], object], list[tuple[object, ...]]]] = [
        (
            "batched(range(7), 3)",
            lambda: eventlog.batched(range(7), 3),
            [(0, 1, 2), (3, 4, 5), (6,)],
        ),
        ("batched(range(6), 3)", lambda: eventlog.batched(range(6), 3), [(0, 1, 2), (3, 4, 5)]),
        ("batched([], 3)", lambda: eventlog.batched([], 3), []),
        (
            "batched(['a', 'b', 'c'], 2)",
            lambda: eventlog.batched(["a", "b", "c"], 2),
            [("a", "b"), ("c",)],
        ),
    ]
    for label, call, expected in cases:
        actual = call_within(lambda: as_tuples(call()), seconds=LIMIT)  # noqa: B023  立即调用
        if actual != expected:
            note = "每 size 个一批，最后一批可以不满，但不能产出空的一批"
            if len(actual) == 10 and len(set(actual)) == 1:
                note = (
                    "传入列表时一直产出同一批：每次 islice(items, size) 都从列表开头重新取。"
                    "先 iterator = iter(items)，再从 iterator 里取"
                )
            fail(note, expected=f"{label} 产出 {expected}", actual=f"产出 {actual}（最多取 10 批）")
    assert_raises(
        ValueError,
        lambda: eventlog.batched([1, 2, 3], 0),
        note="size=0 时调用 batched 就该抛出 ValueError，不能等到第一次取值。"
        "生成器函数的函数体（包括参数检查）要等第一次取值才执行：检查参数的部分放在普通函数里，"
        "检查完再返回内层生成器",
    )


def test_batched_lazy(eventlog: ModuleType) -> None:
    """batched 取一批只从输入拿一批的量，无穷的输入也能用"""
    pulled = 0

    def source() -> Iterator[int]:
        nonlocal pulled
        for value in range(100_000):
            pulled += 1
            yield value

    batches = call_within(lambda: eventlog.batched(source(), 3), seconds=LIMIT)
    if pulled != 0:
        fail(
            "调用 batched 就消耗了输入。把读输入的循环放在惰性迭代器里，取值时再读",
            expected="只创建分批迭代器时，从输入拿 0 个",
            actual=f"拿了 {pulled} 个",
        )
    first = call_within(lambda: tuple(next(iter(batches))), seconds=LIMIT)
    if pulled != 3:
        fail(
            "第一批收满后就应立即产出。为了判断下一批而多取一条，也会提前消耗输入。"
            "用 islice 每次只取 size 个",
            expected="取第一批时从输入拿 3 个",
            actual=f"拿了 {pulled} 个",
        )
    if first != (0, 1, 2):
        fail("第一批应该是输入的前 3 个", expected=(0, 1, 2), actual=first)
    endless = call_within(
        lambda: as_tuples(itertools.islice(eventlog.batched(itertools.count(), 2), 3)),
        seconds=LIMIT,
    )
    if endless != [(0, 1), (2, 3), (4, 5)]:
        fail(
            "输入是 itertools.count() 这种没有尽头的迭代器时，也能一批一批地取",
            expected="前 3 批是 [(0, 1), (2, 3), (4, 5)]",
            actual=f"{endless}",
        )


# ---- tail ----


def test_tail(eventlog: ModuleType) -> None:
    """tail 返回最后 n 条，内存里只留 n 条"""
    cases: list[tuple[str, Callable[[], object], list[object]]] = [
        ("tail(range(10), 3)", lambda: eventlog.tail(range(10), 3), [7, 8, 9]),
        ("tail(range(100), 7)", lambda: eventlog.tail(range(100), 7), list(range(93, 100))),
        ("tail([1, 2], 5)", lambda: eventlog.tail([1, 2], 5), [1, 2]),
        ("tail(iter([1, 2, 3]), 0)", lambda: eventlog.tail(iter([1, 2, 3]), 0), []),
    ]
    for label, call, expected in cases:
        actual = call_within(call, seconds=LIMIT)
        if list(actual) != expected:  # type: ignore[call-overload]
            note = "返回最后 n 个；不够 n 个时全部返回"
            if label.endswith(", 0)"):
                note = "n=0 时应该返回空列表。注意 items[-0:] 就是 items[0:]，会返回全部"
            fail(note, expected=f"{label} 返回 {expected}", actual=f"返回 {actual!r}")

    count = 20_000
    filler = "x" * 1000

    def lines() -> Iterator[str]:
        for index in range(count):
            yield f"{index:06d}" + filler  # 每次新建一个约 1 KB 的字符串，一共约 20 MB

    last, peak = peak_mb(lambda: eventlog.tail(lines(), 3), BIG_LIMIT)
    if [item[:6] for item in last] != ["019997", "019998", "019999"]:
        fail(
            "应该返回最后 3 个",
            expected=["019997…", "019998…", "019999…"],
            actual=[item[:6] for item in last],
        )
    if peak > MEMORY_LIMIT_MB:
        fail(
            "tail 把整个输入都留在了内存里：list(items) 会装下全部。"
            "用 collections.deque(items, maxlen=n)，满了自动丢掉最旧的",
            expected=f"从 2 万个约 1 KB 的字符串里取最后 3 个，内存峰值不超过 {MEMORY_LIMIT_MB} MB",
            actual=f"内存峰值 {peak:.0f} MB",
        )


# ---- atomic_writer ----


def leftovers(directory: Path, keep: str) -> list[str]:
    return sorted(name for name in os.listdir(directory) if name != keep)


def test_atomic_replace(
    eventlog: ModuleType, workdir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """atomic_writer 写的过程中原文件保持旧内容，正常结束后用同目录的临时文件替换，不留临时文件"""
    path = write_lines(workdir / "summary.json", "旧内容")
    seen: list[str] = []

    def write() -> None:
        with eventlog.atomic_writer(path) as file:
            file.write("新内容的前一半")
            file.flush()
            seen.append(path.read_text(encoding="utf-8"))  # 这时另一个读者来读
            file.write("，后一半")

    disappeared = False
    outside: list[str] = []
    directory = path.parent.resolve()

    def observe(name: str) -> Callable[..., None]:
        operation: Callable[..., None] = getattr(os, name)

        def change_path(*args: Any, **kwargs: Any) -> None:
            nonlocal disappeared
            if name in ("rename", "replace"):
                source = Path(os.fsdecode(args[0] if args else kwargs["src"])).resolve()
                # 目标目录里现建的子目录也在同一个文件系统上
                if not source.is_relative_to(directory):
                    outside.append(source.name)
            operation(*args, **kwargs)
            disappeared |= not path.exists()

        return change_path

    with ExitStack() as stack:
        # POSIX 上打开的旧文件在路径被替换后仍可读；Windows 上句柄可能阻止替换。
        old_reader = (
            stack.enter_context(path.open(encoding="utf-8")) if os.name == "posix" else None
        )
        patch = stack.enter_context(monkeypatch.context())
        # 路径操作返回时立即检查，避免靠后台轮询碰上先删再建的空档。
        patch_file_operations(
            patch,
            eventlog,
            *((os, name, observe(name)) for name in ("unlink", "remove", "rename", "replace")),
        )
        call_within(write, seconds=LIMIT)
        from_old_reader = old_reader.read() if old_reader is not None else None

    if disappeared:
        fail(
            "提交时目标路径曾经消失。先删除或移走旧文件再放上新文件，中间读者会打不开文件",
            expected="直到新文件接替前，目标路径一直指向旧文件",
            actual="一次路径操作结束时，目标文件不存在",
        )
    if outside:
        fail(
            "临时文件没有建在目标文件所在的目录。os.replace 只在同一个文件系统里是原子的，"
            "系统临时目录可能在另一个文件系统上，替换会直接失败。"
            "用 tempfile.mkstemp(dir=target.parent)",
            expected="替换用的临时文件和 summary.json 在同一个目录",
            actual=f"拿别的目录里的 {outside[0]} 来替换",
        )
    if from_old_reader is not None and from_old_reader != "旧内容":
        fail(
            "提交改写了旧文件本身。把临时文件复制到目标路径会改动别的读者已经打开的文件",
            expected="提交前打开的读者仍能读到 '旧内容'",
            actual=f"提交后从旧句柄读到 {from_old_reader!r}",
        )
    if seen != ["旧内容"]:
        fail(
            "写到一半时，别的读者读到的应该还是完整的旧文件：先写进同目录的临时文件，"
            "with 块正常结束后再用 os.replace 一次换过去",
            expected="写到一半时读到 '旧内容'",
            actual=f"读到 {seen[0]!r}" if seen else "没读到",
        )
    after = path.read_text(encoding="utf-8")
    if after != "新内容的前一半，后一半":
        fail(
            "with 块结束后，文件是完整的新内容",
            expected="'新内容的前一半，后一半'",
            actual=repr(after),
        )
    extra = leftovers(workdir, "summary.json")
    if extra:
        fail(
            "正常结束后，临时文件已经换成了目标文件，目录里不该再有别的文件",
            expected="只有 summary.json",
            actual=f"还有 {extra}",
        )

    fresh = workdir / "new.json"
    exists_during: list[bool] = []

    def write_new() -> None:
        with eventlog.atomic_writer(fresh) as file:
            file.write("第一版")
            file.flush()
            exists_during.append(fresh.exists())

    call_within(write_new, seconds=LIMIT)
    if exists_during != [False] or fresh.read_text(encoding="utf-8") != "第一版":
        fail(
            "目标文件原来不存在时，写完之前它也不该出现：读者要么看不到它，要么看到完整的内容",
            expected="写的过程中 new.json 不存在，结束后内容是 '第一版'",
            actual=f"写的过程中 new.json {'已经存在' if exists_during == [True] else '不存在'}",
        )


def write_then_fail(eventlog: ModuleType, path: Path, error: BaseException) -> BaseException | None:
    """在 with 块里写一半后抛出 error，返回 with 语句抛出的异常（没有就是 None）。"""
    try:
        with eventlog.atomic_writer(path) as file:
            file.write("写了一半")
            file.flush()
            raise error
    except BaseException as raised:  # KeyboardInterrupt 也在这里接住，不让它打断判题
        return raised
    return None


def described(error: BaseException, eventlog: ModuleType) -> str:
    """「类型: 原文（eventlog.py 第几行）」；出错的地方不在学习者代码里时不写位置。"""
    lines = [
        frame.lineno
        for frame in traceback.extract_tb(error.__traceback__)
        if eventlog.__file__ and Path(frame.filename) == Path(eventlog.__file__)
    ]
    where = f"（eventlog.py 第 {lines[-1]} 行）" if lines else ""
    text = str(error)
    if isinstance(error, OSError) and error.filename is not None:
        text = f"{error.strerror}: {os.path.basename(os.fsdecode(error.filename))!r}"
    return f"{type(error).__name__}: {text}{where}"


def interrupted_after_replace(
    eventlog: ModuleType, path: Path
) -> tuple[bool, BaseException | None]:
    """正常写完，但在替换刚完成时抛出 KeyboardInterrupt。

    返回有没有走到这一步，以及 with 语句抛出的异常。
    """
    interrupted = False

    def then_interrupt(operation: Callable[..., None]) -> Callable[..., None]:
        def change_path(*args: Any, **kwargs: Any) -> None:
            nonlocal interrupted
            operation(*args, **kwargs)
            if path.read_text(encoding="utf-8") == "新内容":  # 换的是目标文件，不是别的改名
                interrupted = True
                raise KeyboardInterrupt

        return change_path

    with pytest.MonkeyPatch.context() as patch:
        patch_file_operations(
            patch,
            eventlog,
            *((os, name, then_interrupt(getattr(os, name))) for name in ("rename", "replace")),
        )
        try:
            with eventlog.atomic_writer(path) as file:
                file.write("新内容")
        except BaseException as raised:  # KeyboardInterrupt 也在这里接住，不让它打断判题
            return interrupted, raised
    return interrupted, None


def test_atomic_error(eventlog: ModuleType, workdir: Path) -> None:
    """atomic_writer 块里出错（包括 Ctrl+C）时原文件不变、临时文件删掉，异常照常抛出"""
    path = write_lines(workdir / "summary.json", "旧内容")
    for error in (ValueError("生成摘要失败"), KeyboardInterrupt()):
        name = type(error).__name__
        raised = call_within(partial(write_then_fail, eventlog, path, error), seconds=LIMIT)
        content = path.read_text(encoding="utf-8")
        if content != "旧内容":
            fail(
                f"with 块里抛出 {name} 时原文件要保持原样：内容先写进临时文件，出错就不替换",
                expected="summary.json 仍然是 '旧内容'",
                actual=f"变成了 {content!r}",
            )
        extra = leftovers(workdir, "summary.json")
        if extra:
            note = (
                "with 块里抛出 ValueError 时要删掉临时文件：yield 要包在 try 里，"
                "异常会在 yield 那一行抛出来，不包的话后面的清理代码不会执行"
            )
            if name == "KeyboardInterrupt":
                note = (
                    "按 Ctrl+C（KeyboardInterrupt）时临时文件没删：KeyboardInterrupt "
                    "不是 Exception 的子类，except Exception 接不住它。"
                    "用 except BaseException 或 finally"
                )
            fail(
                note,
                expected="目录里只有 summary.json",
                actual=f"还有 {extra}",
            )
        if raised is None:
            fail(
                f"清理完要把 {name} 原样抛出去：@contextmanager 的生成器里接住异常后不再 raise，"
                "with 就把它吞掉了，调用方以为写成功了",
                expected=f"with 语句抛出 {name}",
                actual="没有异常",
            )
        if raised is not error:
            fail(
                f"with 块里抛出了 {name}，外面接到的却是另一个异常，原来的被盖住了："
                "atomic_writer 自己的代码出了错，或者清理时抛出了新的异常",
                expected=f"with 语句抛出 {name}",
                actual=f"抛出了 {described(raised, eventlog)}",
            )

    interrupted, raised = call_within(
        partial(interrupted_after_replace, eventlog, path), seconds=LIMIT
    )
    if interrupted and not isinstance(raised, KeyboardInterrupt):
        fail(
            "替换刚完成就按下 Ctrl+C：这时临时文件已经改名，不存在了。清理时再删它会抛出 "
            "FileNotFoundError，盖住 KeyboardInterrupt。用 Path(temp_name).unlink(missing_ok=True)",
            expected="with 语句抛出 KeyboardInterrupt",
            actual="没有异常" if raised is None else f"抛出了 {described(raised, eventlog)}",
        )
