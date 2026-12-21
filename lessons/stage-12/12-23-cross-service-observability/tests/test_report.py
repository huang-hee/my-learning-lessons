"""检查验收报告在重放、租户过滤和入口统计时的行为。"""

from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within

SCOPE = {"tenant_id": "north", "workspace_id": "travel"}
OTHER_TENANT = {"tenant_id": "west", "workspace_id": "travel"}
OTHER_WORKSPACE = {"tenant_id": "north", "workspace_id": "finance"}


def event(
    seq: int, event_id: str, scope: dict[str, str] = SCOPE, stream: str = "run-n8"
) -> dict[str, str | int]:
    return {**scope, "stream_id": stream, "sequence": seq, "event_id": event_id}


def test_scope(report: ModuleType) -> None:
    """只读取当前租户、工作区和运行流的事件"""
    own = event(7, "note-5")
    rows = [
        event(7, "note-5", OTHER_TENANT),
        event(7, "note-5", OTHER_WORKSPACE),
        event(7, "note-5", stream="run-n9"),
        own,
    ]
    assert_equal(
        "同一编号在另一个租户、工作区或运行中不属于当前时间线",
        expected=[own],
        actual=call_within(lambda: report.scoped_events(rows, SCOPE, "run-n8"), seconds=1),
    )


def test_order(report: ModuleType) -> None:
    """按序重放事件，忽略旧记录和重复投递，拒绝编号冲突"""
    old, first, last = event(4, "old"), event(6, "first"), event(7, "last")
    actual = call_within(lambda: report.order_events([last, old, first, last], 4), seconds=1)
    assert_equal("已消费到 4，只需按序返回 6 和 7 各一次", expected=[first, last], actual=actual)
    assert_raises(
        ValueError,
        lambda: report.order_events([first, event(6, "other")], 4),
        note="同一序号对应两个事件时必须暴露冲突",
        seconds=1,
    )
    assert_raises(
        ValueError,
        lambda: report.order_events([first, event(10, "first")], 4),
        note="同一事件出现在两个序号时必须暴露冲突",
        seconds=1,
    )


def test_gaps(report: ModuleType) -> None:
    """从已消费游标开始报告能确认的序号缺口"""
    rows = [event(4, "first"), event(5, "second"), event(9, "third")]
    actual = call_within(lambda: report.missing_ranges(rows, 1), seconds=1)
    assert_equal("已消费到 1，缺少两段连续序号", expected=[(2, 3), (6, 8)], actual=actual)
    assert_equal("没有收到新事件时无法确认缺口", expected=[], actual=report.missing_ranges([], 9))


def test_audit(report: ModuleType) -> None:
    """审计只输出当前范围的事件、请求、Trace 和动作"""
    first = {
        "event_id": "approval-1",
        "request_id": "req-A",
        "trace_id": "trace-1",
        "action": "delivery_dead_letter",
    }
    second = {**first, "request_id": "req-B", "action": "delivery_replay"}
    records = [
        {**SCOPE, **first, "internal_detail": "下游响应正文"},
        {**OTHER_TENANT, **first, "internal_detail": "另一个租户"},
        {**SCOPE, **second, "internal_detail": "内部重试参数"},
        {**OTHER_WORKSPACE, **second, "internal_detail": "另一个工作区"},
    ]
    assert_equal(
        "重放沿用事件编号并保留各次请求编号，输出字段使用允许列表",
        expected=[first, second],
        actual=call_within(lambda: report.public_audit(records, SCOPE), seconds=1),
    )


def request(
    elapsed: int, *, eligible: bool = True, correct: bool = True, scope: dict[str, str] = SCOPE
) -> dict[str, str | bool | int]:
    return {**scope, "elapsed_ms": elapsed, "eligible": eligible, "correct": correct}


def test_availability(report: ModuleType) -> None:
    """可用率以合格请求为分母，保留超时和错误应答"""
    samples = [
        request(400),
        request(670),
        request(2000, correct=False),
        request(400, correct=False),
        request(30, eligible=False),
    ]
    assert_equal(
        "2 次正确应答，2 次合格请求失败，客户端预期拒绝排除",
        expected={"correct": 2, "eligible": 4, "ratio": 0.5},
        actual=call_within(lambda: report.availability(samples), seconds=1),
    )
    assert_equal(
        "没有合格请求时可用率应为空",
        expected={"correct": 0, "eligible": 0, "ratio": None},
        actual=report.availability([request(8, eligible=False)]),
    )


def test_p95(report: ModuleType) -> None:
    """入口 P95 只对合格且正确的应答使用最近秩"""
    good = [request(index * 10) for index in range(20, 0, -1)]
    actual = call_within(
        lambda: report.p95([*good, request(5000, correct=False), request(900, eligible=False)]),
        seconds=1,
    )
    assert_equal("20 个成功样本取升序第 19 项", expected=190, actual=actual)
    assert_equal(
        "只有超时时没有成功样本可计算",
        expected=None,
        actual=report.p95(
            [
                request(5000, correct=False),
            ]
        ),
    )
    assert_equal("零毫秒也是有效观测值", expected=0, actual=report.p95([request(0)]))


def test_cost(report: ModuleType) -> None:
    """单位成本包含失败与重试支出，只按成功旅程数分摊"""
    charges = [
        {**SCOPE, "run_id": "r-pass", "micros": 5},
        {**SCOPE, "run_id": "r-pass", "micros": 15},
        {**SCOPE, "run_id": "r-fail", "micros": 10},
    ]
    done = [
        {**SCOPE, "run_id": "r-pass"},
        {**SCOPE, "run_id": "r-pass"},
        {**SCOPE, "run_id": "r-free"},
    ]
    assert_equal(
        "两条完成旅程分摊三条费用，完成事件重读也只计一次",
        expected={"total_micros": 30, "completed": 2, "per_completion_micros": 15},
        actual=call_within(lambda: report.unit_cost(charges, done), seconds=1),
    )
    assert_equal(
        "全失败时仍记录开销，每次完成成本没有值",
        expected={"total_micros": 30, "completed": 0, "per_completion_micros": None},
        actual=report.unit_cost(charges, []),
    )


def test_report(report: ModuleType) -> None:
    """整份报告只统计当前范围，并明确样本无法判定 30 天目标"""
    audit = {
        "event_id": "approval-2",
        "request_id": "req-C",
        "trace_id": "trace-2",
        "action": "note_saved",
    }
    sample = {
        "scope": SCOPE,
        "stream_id": "run-n8",
        "after_sequence": 2,
        "events": [event(5, "e5"), event(3, "e3"), event(4, "e4", OTHER_WORKSPACE)],
        "audit": [
            {**SCOPE, **audit, "internal_detail": "内部核对内容"},
            {**OTHER_WORKSPACE, **audit, "request_id": "req-D", "internal_detail": "他人核对内容"},
        ],
        "requests": [
            request(225),
            request(1500, correct=False, scope=OTHER_WORKSPACE),
            request(990, scope=OTHER_TENANT),
        ],
        "charges": [
            {**SCOPE, "run_id": "r", "micros": 20},
            {**OTHER_TENANT, "run_id": "r", "micros": 100},
        ],
        "completions": [{**SCOPE, "run_id": "r"}, {**OTHER_WORKSPACE, "run_id": "other"}],
    }
    assert_equal(
        "同租户另一工作区和另一租户都不能影响观察结果，100% 可用也只说明本批样本",
        expected={
            "source": "sample",
            "slo_30_day": "not_evaluated",
            "events": ["e3", "e5"],
            "missing_ranges": [(4, 4)],
            "audit": [audit],
            "availability": {"correct": 1, "eligible": 1, "ratio": 1.0},
            "p95_ms": 225,
            "cost": {"total_micros": 20, "completed": 1, "per_completion_micros": 20},
        },
        actual=call_within(lambda: report.build_report(sample), seconds=1),
    )
