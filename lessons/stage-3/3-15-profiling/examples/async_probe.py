# region probe
import asyncio
import cProfile
import pstats
from time import perf_counter


async def wait_one(label: str) -> None:
    start = perf_counter()
    await asyncio.sleep(0.05)
    print(f"{label} 请求端到端：{perf_counter() - start:.3f} s")


async def main() -> None:
    await asyncio.gather(wait_one("A"), wait_one("B"))


start = perf_counter()
with cProfile.Profile() as profile:
    asyncio.run(main())
print(f"合计经过：{perf_counter() - start:.3f} s")
pstats.Stats(profile).strip_dirs().sort_stats("tottime").print_stats(5)
# endregion probe
