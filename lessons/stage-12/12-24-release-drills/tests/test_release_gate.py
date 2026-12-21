from __future__ import annotations

from copy import deepcopy
from types import ModuleType
from typing import TYPE_CHECKING

from lesson_kit import assert_equal, assert_raises

if TYPE_CHECKING:
    from release_gate import Drill, Status


def drills() -> list[Drill]:
    return [
        {"case": "disconnect", "observations": {"missing_events": 0, "duplicate_events": 0}},
        {"case": "duplicate", "observations": {"delivery_attempts": 2, "applied_receipts": 1}},
        {"case": "timeout", "observations": {"attempts": 2, "created_tickets": 1}},
        {
            "case": "slow_client",
            "observations": {"slow_connection_closed": 1, "fast_client_completed": 1},
        },
        {
            "case": "restart",
            "observations": {"pending_before": 1, "pending_after": 1, "key_changed": 0},
        },
        {
            "case": "rollback",
            "observations": {
                "candidate_health": 200,
                "candidate_business": 503,
                "restored_config": "edge-config-r7",
                "recovered_health": 200,
                "old_session_read": 200,
                "new_session_created": 201,
                "new_session_read": 200,
            },
        },
    ]


def passed_drills() -> dict[str, Status]:
    return dict.fromkeys((row["case"] for row in drills()), "passed")


def test_complete_drills(gate: ModuleType) -> None:
    """按场景识别齐全、缺失和重复的演练记录"""
    rows = drills()
    shuffled = rows[::-1]
    result = gate.evaluate_drills(shuffled, "edge-config-r7")
    assert_equal("六条记录换序后仍能按场景匹配", expected=passed_drills(), actual=result)
    assert_equal("核对时不用修改原始演练记录", expected=drills()[::-1], actual=shuffled)
    missing_field = deepcopy(rows[3])
    del missing_field["observations"]["fast_client_completed"]
    duplicate = deepcopy(rows[2])
    assert_equal(
        "没跑重启、慢客户端缺旁路观测、超时重复两份，分别给出对应状态",
        expected={
            **passed_drills(),
            "restart": "missing",
            "slow_client": "missing",
            "timeout": "failed",
        },
        actual=gate.evaluate_drills(
            [*rows[:3], duplicate, missing_field, rows[5]], "edge-config-r7"
        ),
    )


def test_recovery_invariants(gate: ModuleType) -> None:
    """从实际观察发现断线缺口、重复副作用、恢复丢失和旁路故障"""
    rows = drills()
    for index, field, value in [
        (0, "missing_events", 1),
        (0, "duplicate_events", 1),
        (1, "delivery_attempts", 1),
        (1, "applied_receipts", 2),
        (2, "attempts", 1),
        (2, "created_tickets", 2),
        (3, "slow_connection_closed", 0),
        (3, "fast_client_completed", 0),
        (4, "pending_before", 0),
        (4, "pending_after", 0),
        (4, "key_changed", 1),
    ]:
        changed = deepcopy(rows)
        case = changed[index]["case"]
        changed[index]["observations"][field] = value
        assert_equal(
            f"{case} 的观测 {field}={value} 应被判为演练失败",
            expected={**passed_drills(), case: "failed"},
            actual=gate.evaluate_drills(changed, "edge-config-r7"),
        )


def test_rollback_drill(gate: ModuleType) -> None:
    """回滚演练核对前一份配置、健康状态和新旧业务读写"""
    rows = drills()
    wrong_observations: list[tuple[str, int | str]] = [
        ("candidate_health", 503),
        ("candidate_business", 200),
        ("restored_config", "edge-config-candidate"),
        ("recovered_health", 503),
        ("old_session_read", 404),
        ("new_session_created", 503),
        ("new_session_read", 404),
    ]
    for field, value in wrong_observations:
        changed = deepcopy(rows)
        changed[-1]["observations"][field] = value
        assert_equal(
            f"还原过程的 {field}={value}，回滚演练不能通过",
            expected="failed",
            actual=gate.evaluate_drills(changed, "edge-config-r7").get("rollback"),
        )
    rows[-1]["observations"]["restored_config"] = "edge-config-r9"
    assert_equal(
        "前一份配置标识从输入读取，演练应支持新的配置编号",
        expected="passed",
        actual=gate.evaluate_drills(rows, "edge-config-r9").get("rollback"),
    )


def test_capacity(gate: ModuleType) -> None:
    """失败计入采样分母，P95 只用成功样本，无样本保留未知"""
    cases: list[tuple[list[int | None], int, tuple[float | None, int | None, float]]] = [
        ([*reversed(range(10, 210, 10)), None, None], 2000, (20 / 22, 190, 11.0)),
        ([800, None], 1000, (0.5, 800, 2.0)),
        ([None, None], 500, (0.0, None, 4.0)),
        ([], 1000, (None, None, 0.0)),
    ]
    for durations, elapsed, expected in cases:
        stats = gate.summarize_capacity(durations, elapsed)
        assert_equal(
            f"用整批 {elapsed}ms 内的 {len(durations)} 个合格请求计算三项指标",
            expected=expected,
            actual=(stats["availability"], stats["p95_ms"], stats["requests_per_second"]),
        )
    assert_raises(ValueError, lambda: gate.summarize_capacity([10], 0), note="整批耗时不能是 0")


def test_cost(gate: ModuleType) -> None:
    """把全部尝试与共享开销除以完成数，零完成保留未知"""
    for costs, shared, completed, expected in [
        ([13, 16, 5, 3], 8, 2, 22.5),
        ([0], 0, 1, 0),
        ([8, 3], 4, 0, None),
    ]:
        assert_equal(
            f"{costs} 是全部尝试的支出，分摊 {shared}，完成旅程 {completed} 次",
            expected=expected,
            actual=gate.unit_cost(costs, shared, completed),
        )


def test_block_before_switch(gate: ModuleType) -> None:
    """未接流量时，单项失败或证据未知就阻断发布"""
    base = passed_drills()
    capacity = {"availability": 0.999, "p95_ms": 800, "requests_per_second": 12.5}
    cases = [
        ({}, capacity, 15),
        ({**base, "restart": "failed"}, capacity, 15),
        ({**base, "slow_client": "missing"}, capacity, 15),
        (base, {**capacity, "availability": 0.9989}, 15),
        (base, {**capacity, "p95_ms": 801}, 15),
        (base, {**capacity, "p95_ms": None}, 15),
        (base, {**capacity, "requests_per_second": 12.4}, 15),
        (base, capacity, None),
        (base, capacity, 15.1),
    ]
    for evidence, stats, cost in cases:
        assert_equal(
            f"上线前存在未满足的门槛：演练 {evidence}，采样 {stats}，单位成本 {cost}",
            expected="block",
            actual=gate.decide_release(
                evidence,
                stats,
                cost,
                required_rps=12.5,
                budget_micros=15,
                deployed=False,
                live_smoke="missing",
                previous_config_compatible=True,
            ),
        )


def test_rollback_or_hold(gate: ModuleType) -> None:
    """已接流量且业务冒烟失败时，只有验证过回滚且兼容才建议回滚"""
    base = passed_drills()
    capacity = {"availability": 1.0, "p95_ms": 100, "requests_per_second": 24.0}
    for evidence, compatible, live_smoke, expected in [
        (base, True, "failed", "rollback"),
        (base, False, "failed", "hold"),
        ({**base, "rollback": "missing"}, True, "failed", "hold"),
        ({**base, "rollback": "failed"}, True, "failed", "hold"),
        (base, True, "missing", "hold"),
    ]:
        assert_equal(
            f"上线后冒烟 {live_smoke}，回滚演练 {evidence['rollback']}，旧配置兼容 {compatible}",
            expected=expected,
            actual=gate.decide_release(
                evidence,
                capacity,
                10,
                required_rps=10,
                budget_micros=20,
                deployed=True,
                live_smoke=live_smoke,
                previous_config_compatible=compatible,
            ),
        )


def test_publish_or_continue(gate: ModuleType) -> None:
    """门槛齐全才放行上线，接流量后还需确认冒烟成功才继续"""
    base = passed_drills()
    capacity = {"availability": 0.999, "p95_ms": 800, "requests_per_second": 8.25}
    cases = [
        (False, base, capacity, 50, "missing", "publish"),
        (True, base, capacity, 50, "passed", "continue"),
        (True, {**base, "restart": "failed"}, capacity, 50, "passed", "hold"),
        (True, base, {**capacity, "p95_ms": 801}, 50, "passed", "hold"),
        (True, base, capacity, 51, "passed", "hold"),
    ]
    for deployed, evidence, stats, cost, smoke, expected in cases:
        assert_equal(
            f"已接流量={deployed}，冒烟={smoke}，重启={evidence['restart']}，"
            f"P95={stats['p95_ms']}，单位成本={cost}",
            expected=expected,
            actual=gate.decide_release(
                evidence,
                stats,
                cost,
                required_rps=8.25,
                budget_micros=50,
                deployed=deployed,
                live_smoke=smoke,
                previous_config_compatible=False,
            ),
        )
