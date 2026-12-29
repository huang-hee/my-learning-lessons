"""1 秒来 200 个请求，同时只能做 8 个，每个 0.1 秒。用虚拟时间算，不用真的等。"""

import heapq
import math

SLOTS, SERVICE, ARRIVALS, DEADLINE = 8, 0.1, 200, 1.0


# region queue
def simulate(max_waiting: int | None) -> tuple[list[float], int]:
    """返回每个被接受的请求排了多久的队，和拒绝了几个。"""
    free_at = [0.0] * SLOTS  # 每个槽位什么时候空出来
    starts: list[float] = []  # 已接受的请求什么时候开始做
    waits: list[float] = []
    refused = 0
    for number in range(ARRIVALS):
        now = number / ARRIVALS
        if max_waiting is not None and sum(start > now for start in starts) >= max_waiting:
            refused += 1
            continue
        start = max(now, heapq.heappop(free_at))
        heapq.heappush(free_at, start + SERVICE)
        starts.append(start)
        waits.append(start - now)
    return waits, refused


# endregion queue

for title, max_waiting in [("不限排队", None), ("最多排 40 个", 40)]:
    waits, refused = simulate(max_waiting)
    ordered = sorted(waits)
    p50, p95 = (ordered[math.ceil(len(ordered) * share) - 1] for share in (0.5, 0.95))
    late = sum(wait + SERVICE > DEADLINE for wait in waits)
    print(f"{title}：接受 {len(waits)} 个，拒绝 {refused} 个")
    print(f"  排队时间 p50 {p50:.2f} 秒，p95 {p95:.2f} 秒；超过 1 秒期限的 {late} 个")
