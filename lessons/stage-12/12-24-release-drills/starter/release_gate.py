from typing import Literal, TypedDict


class Drill(TypedDict):
    case: str
    observations: dict[str, int | str]


class Capacity(TypedDict):
    availability: float | None
    p95_ms: int | None
    requests_per_second: float


Status = Literal["passed", "failed", "missing"]
Decision = Literal["publish", "block", "continue", "hold", "rollback"]
Smoke = Literal["passed", "failed", "missing"]

# 教学场景的固定期望。每一项都来自故障后的业务结果或恢复记录。
EXPECTED: dict[str, dict[str, int | str]] = {
    "disconnect": {"missing_events": 0, "duplicate_events": 0},
    "duplicate": {"delivery_attempts": 2, "applied_receipts": 1},
    "timeout": {"attempts": 2, "created_tickets": 1},
    "slow_client": {"slow_connection_closed": 1, "fast_client_completed": 1},
    "restart": {"pending_before": 1, "pending_after": 1, "key_changed": 0},
}


# region drills
def evaluate_drills(drills: list[Drill], previous_config: str) -> dict[str, Status]:
    return {}


# endregion drills


# region metrics
def summarize_capacity(durations_ms: list[int | None], elapsed_ms: int) -> Capacity:
    return {"availability": None, "p95_ms": None, "requests_per_second": 0.0}


def unit_cost(
    attempt_costs_micros: list[int], shared_cost_micros: int, completed: int
) -> float | None:
    return None


# endregion metrics


# region decision
def decide_release(
    drills: dict[str, Status],
    capacity: Capacity,
    cost_per_success: float | None,
    *,
    required_rps: float,
    budget_micros: int,
    deployed: bool,
    live_smoke: Smoke,
    previous_config_compatible: bool,
) -> Decision:
    return "hold"


# endregion decision
