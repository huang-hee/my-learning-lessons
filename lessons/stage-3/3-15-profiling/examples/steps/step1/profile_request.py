# region imports
import asyncio
import cProfile
import pstats
from argparse import ArgumentParser

from list_stats import StatsService
from policy_cache import PolicyCache
from stats_source import StatsSource, make_source

# endregion imports


# region workload
async def run(source: StatsSource, size: int) -> None:
    service = StatsService(source, PolicyCache(source))
    for _ in range(3):
        await service.list("alice", limit=size)
    for name, count in sorted(source.calls.items()):
        print(f"{name}: {count}")


# endregion workload


def main() -> None:
    parser = ArgumentParser()
    parser.add_argument("--size", type=int, choices=(50, 100), default=100)
    args = parser.parse_args()
    source = make_source(args.size)
    with cProfile.Profile() as profile:
        asyncio.run(run(source, args.size))

    print("\n按自身时间排序（筛选课程代码）")
    stats = pstats.Stats(profile).strip_dirs()
    stats.sort_stats("tottime").print_stats(r"list_stats|policy_cache|stats_source")
    print("谁调用了 same_session")
    stats.print_callers("same_session")
    entries = profile.getstats()
    total = sum(entry.inlinetime for entry in entries)
    for entry in entries:
        if not isinstance(entry.code, str) and entry.code.co_name == "find_label":
            print(
                f"find_label 自身 {entry.inlinetime * 1000:.3f} ms，"
                f"累计 {entry.totaltime * 1000:.3f} ms，"
                f"占整次剖析的 {entry.totaltime / total:.1%}"
            )


if __name__ == "__main__":
    main()
