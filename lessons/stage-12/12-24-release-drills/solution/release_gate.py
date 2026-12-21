from math import ceil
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
    expected: dict[str, dict[str, int | str]] = {
        **EXPECTED,
        "rollback": {
            "candidate_health": 200,
            "candidate_business": 503,
            "restored_config": previous_config,
            "recovered_health": 200,
            "old_session_read": 200,
            "new_session_created": 201,
            "new_session_read": 200,
        },
    }
    observed: dict[str, list[dict[str, int | str]]] = {}
    for drill in drills:
        observed.setdefault(drill["case"], []).append(drill["observations"])

    return {case: check_case(observed.get(case, []), facts) for case, facts in expected.items()}


def check_case(rows: list[dict[str, int | str]], expected: dict[str, int | str]) -> Status:
    if not rows:
        return "missing"
    if len(rows) != 1:
        return "failed"
    observations = rows[0]
    if any(key not in observations for key in expected):
        return "missing"
    return (
        "passed" if all(observations[key] == value for key, value in expected.items()) else "failed"
    )


# endregion drills


# region metrics
def summarize_capacity(durations_ms: list[int | None], elapsed_ms: int) -> Capacity:
    if elapsed_ms <= 0:
        raise ValueError("采样总耗时必须大于 0")
    successful = sorted(duration for duration in durations_ms if duration is not None)
    total = len(durations_ms)
    return {
        "availability": len(successful) / total if total else None,
        "p95_ms": successful[ceil(len(successful) * 0.95) - 1] if successful else None,
        "requests_per_second": total * 1000 / elapsed_ms,
    }


def unit_cost(
    attempt_costs_micros: list[int], shared_cost_micros: int, completed: int
) -> float | None:
    if completed == 0:
        return None
    return (sum(attempt_costs_micros) + shared_cost_micros) / completed


# endregion metrics


# region gates
def all_gates_pass(
    drills: dict[str, Status],
    capacity: Capacity,
    cost_per_success: float | None,
    *,
    required_rps: float,
    budget_micros: int,
) -> bool:
    availability = capacity["availability"]
    p95_ms = capacity["p95_ms"]
    return (
        all(drills.get(case) == "passed" for case in (*EXPECTED, "rollback"))
        and availability is not None
        and availability >= 0.999
        and p95_ms is not None
        and p95_ms <= 800
        and capacity["requests_per_second"] >= required_rps
        and cost_per_success is not None
        and cost_per_success <= budget_micros
    )


# endregion gates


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
    if deployed and live_smoke == "failed":
        return (
            "rollback"
            if previous_config_compatible and drills.get("rollback") == "passed"
            else "hold"
        )

    ready = all_gates_pass(
        drills,
        capacity,
        cost_per_success,
        required_rps=required_rps,
        budget_micros=budget_micros,
    )
    if not deployed:
        return "publish" if ready else "block"
    return "continue" if ready and live_smoke == "passed" else "hold"


# endregion decision
