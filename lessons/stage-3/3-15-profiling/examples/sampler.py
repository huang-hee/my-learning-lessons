import cProfile
import json
import sys
import threading
from collections import Counter
from collections.abc import Callable
from time import perf_counter

LABELS = [(str(i), "项目") for i in range(300)]
IDS = [str(i) for i in range(300)]


# region work
def same_session(label_id: str, session_id: str) -> bool:
    return label_id == session_id


def find_label(session_id: str) -> str | None:
    for label_id, text in LABELS:
        if same_session(label_id, session_id):
            return text
    return None


def encode(rows: list[str | None]) -> str:
    return "".join(json.dumps(rows, ensure_ascii=False) for _ in range(120))


def build_page() -> str:
    return encode([find_label(key) for key in IDS])


# endregion work


# region sampler
type Stack = tuple[str, ...]


def sample(work: Callable[[], object], interval: float = 0.001) -> Counter[Stack]:
    """每隔一小会儿看一眼主线程停在哪，记下整条调用栈，不管它调用了多少次。"""
    target = threading.get_ident()
    done = threading.Event()
    stacks: Counter[Stack] = Counter()

    def watch() -> None:
        while not done.wait(interval):
            frame = sys._current_frames().get(target)
            names: list[str] = []
            while frame is not None:
                names.append(frame.f_code.co_name)
                frame = frame.f_back
            stacks[tuple(reversed(names))] += 1

    before = sys.getswitchinterval()
    sys.setswitchinterval(0.0005)
    watcher = threading.Thread(target=watch)
    watcher.start()
    try:
        work()
    finally:
        done.set()
        watcher.join()
        sys.setswitchinterval(before)
    return stacks


# endregion sampler


# region flame
def show_flame(stacks: Counter[Stack], root: str) -> None:
    """每个函数一行：缩进是调用深度，方块的长度是它出现在多少份样本里。"""
    widths: Counter[Stack] = Counter()
    for stack, count in stacks.items():
        if root in stack:
            path = stack[stack.index(root) :]
            for depth in range(1, len(path) + 1):
                widths[path[:depth]] += count
    total = widths[(root,)]
    for path in sorted(widths):
        share = widths[path] / total
        if share >= 0.02:
            print(f"{'  ' * (len(path) - 1) + path[-1]:<24}{'█' * round(share * 30)} {share:.0%}")


# endregion flame


def work() -> None:
    for _ in range(100):
        build_page()


def share_of(profile: cProfile.Profile, name: str) -> float:
    times = {
        entry.code.co_name: entry.totaltime
        for entry in profile.getstats()
        if not isinstance(entry.code, str)
    }
    return times[name] / times["build_page"]


def main() -> None:
    start = perf_counter()
    work()
    plain = perf_counter() - start
    start = perf_counter()
    for _ in range(100):
        for key in IDS:
            find_label(key)
    alone = perf_counter() - start

    start = perf_counter()
    with cProfile.Profile() as profile:
        work()
    traced = perf_counter() - start

    start = perf_counter()
    stacks = sample(work)
    sampled = perf_counter() - start

    in_find = sum(n for stack, n in stacks.items() if "find_label" in stack)
    in_page = sum(n for stack, n in stacks.items() if "build_page" in stack)
    print(f"不剖析：{plain:.2f} s，单独计时 find_label 占 {alone / plain:.0%}")
    print(f"cProfile：{traced:.2f} s，find_label 占 {share_of(profile, 'find_label'):.0%}")
    print(f"采样 {stacks.total()} 次：{sampled:.2f} s，find_label 占 {in_find / in_page:.0%}\n")
    show_flame(stacks, "build_page")


if __name__ == "__main__":
    main()
