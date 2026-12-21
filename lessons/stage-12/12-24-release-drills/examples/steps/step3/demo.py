from release_gate import (
    Capacity,
    Drill,
    Smoke,
    decide_release,
    evaluate_drills,
    summarize_capacity,
    unit_cost,
)


def sample_drills() -> list[Drill]:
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
                "restored_config": "edge-config-blue",
                "recovered_health": 200,
                "old_session_read": 200,
                "new_session_created": 201,
                "new_session_read": 200,
            },
        },
    ]


def main() -> None:
    print("第 1 幕　核对故障观察（练习样本）")
    drills = sample_drills()
    evidence = evaluate_drills(drills, "edge-config-blue")
    lost = evaluate_drills([row for row in drills if row["case"] != "restart"], "edge-config-blue")
    print(f"回滚：{evidence.get('rollback')}；重启记录没采到：{lost.get('restart')}")

    print("第 2 幕　用本轮样本算容量与成本")
    bounded = summarize_capacity([90, 140, 120, 100], elapsed_ms=200)
    failed = summarize_capacity([90, 140, 120, None], elapsed_ms=200)
    cost = unit_cost([15, 35, 5], shared_cost_micros=5, completed=2)
    print(f"请求 {bounded['requests_per_second']} 次/秒；一次超时后可用性 {failed['availability']}")
    print(f"成功样本 P95 {failed['p95_ms']}ms；每条完成旅程 {cost} 微元")

    print("第 3 幕　按阶段做决定")
    scenarios: list[tuple[str, Capacity, bool, Smoke]] = [
        ("接流量前，样本满足门槛", bounded, False, "missing"),
        ("接流量前，出现一次超时", failed, False, "missing"),
        ("接流量后，业务冒烟失败", bounded, True, "failed"),
    ]
    for label, capacity, deployed, smoke in scenarios:
        decision = decide_release(
            evidence,
            capacity,
            cost,
            required_rps=20,
            budget_micros=30,
            deployed=deployed,
            live_smoke=smoke,
            previous_config_compatible=True,
        )
        print(f"{label} → {decision}")


if __name__ == "__main__":
    main()
