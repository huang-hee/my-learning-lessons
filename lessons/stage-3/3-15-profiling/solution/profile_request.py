# region imports
import asyncio
import cProfile
import json
import pstats
import secrets
from argparse import ArgumentParser
from pathlib import Path

from list_stats import StatsService
from policy_cache import PolicyCache
from stats_source import Sample, make_sample, make_source

# endregion imports


# region sample
WORKLOAD = Path(__file__).with_name("workload.json")


def my_seed() -> int:
    """第一次运行时随机取一个种子，存进 workload.json，以后都用同一份样本。"""
    if not WORKLOAD.is_file():
        WORKLOAD.write_text(json.dumps({"seed": secrets.randbelow(1_000_000)}) + "\n")
    seed: int = json.loads(WORKLOAD.read_text())["seed"]
    return seed


# endregion sample


# region workload
async def run(sample: Sample) -> None:
    source = sample.source
    service = StatsService(source, PolicyCache(source))
    for _ in range(sample.requests):
        await service.list("alice", limit=sample.size)
    for name, count in sorted(source.calls.items()):
        print(f"{name}: {count}")


# endregion workload


def main() -> None:
    parser = ArgumentParser()
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--size", type=int, choices=(50, 100), default=100)
    choice.add_argument("--mine", action="store_true", help="用 workload.json 里自己的样本")
    choice.add_argument("--seed", type=int, help="用指定种子的样本")
    args = parser.parse_args()
    if args.mine or args.seed is not None:
        seed = my_seed() if args.mine else args.seed
        sample = make_sample(seed)
        print(f"样本 {seed}：{sample.requests} 次请求，每页 {sample.size} 条")
    else:
        sample = Sample(make_source(args.size), args.size, 3)
    with cProfile.Profile() as profile:
        asyncio.run(run(sample))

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
