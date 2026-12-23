"""等用户确认的那段时间，记成单独的步骤。等的时候没有代码在跑，不能用 with 包住。"""

from chat import read_tool_calls
from state import Approval, Run
from tracing import Span, Trace, current


def to_span(run: Run, trace: Trace, call_id: str, approval: Approval) -> Span:
    ids = (run.id, trace.trace_id, approval.span_id, None, approval.seq)
    step = Span(*ids, "approval", approval.name, approval.asked_at_ms)
    step.set(call_id=call_id)
    if approval.approved is None:
        step.status = "waiting"
        return step
    step.duration_ms = max(approval.decided_at_ms - approval.asked_at_ms, 0)
    step.set(
        decision="approved" if approval.approved else "rejected",
        decided_by=approval.decided_by or None,
        changed=",".join(approval.changed) or None,
    )
    return step


# region approvals
def write_waits(run: Run) -> None:
    """停下来等确认时：每个在等的调用写一行，状态是 waiting。"""
    place = current.get()
    if place is None or run.pending is None or run.status != "waiting_approval":
        return
    trace = place[0]
    names = {call_id: name for call_id, name, _ in read_tool_calls(run.pending.assistant)}
    for call_id in run.pending.waiting:
        if call_id not in run.approvals:
            step = trace.new_span(None, "approval", names[call_id])
            run.approvals[call_id] = Approval(step.seq, step.span_id, step.name, step.started_at_ms)
            trace.spans.append(to_span(run, trace, call_id, run.approvals[call_id]))


def write_decisions(run: Run) -> None:
    """接着跑时：已经决定的再写一行，编号和上次一样，读的时候以后写的为准。"""
    place = current.get()
    if place is None:
        return
    for call_id, approval in list(run.approvals.items()):
        if approval.approved is not None:
            place[0].spans.append(to_span(run, place[0], call_id, approval))
            del run.approvals[call_id]


# endregion approvals
