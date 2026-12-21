from concurrent.futures import Future, wait
from dataclasses import replace
from functools import partial
from threading import Event, Thread
from types import ModuleType

from lesson_kit import assert_equal, assert_raises


def test_no_evidence(planning: ModuleType) -> None:
    """拒答和没有引用的回答都不生成笔记计划"""
    for status, content, citations in [
        ("refused", None, []),
        ("refused", "可疑的正文", [{"sourceId": "docs"}]),
        ("answered", "正文缺出处", []),
        ("answered", "", [{"sourceId": "docs"}]),
    ]:
        answer = {"status": status, "answer": content, "citations": citations}
        assert_equal(
            "无可用的带引用回答时不能进入写入流程",
            expected=None,
            actual=planning.build_plan(answer, "核对结果"),
        )


def test_build_plan(planning: ModuleType) -> None:
    """有引用的回答用编辑后的标题生成保存计划"""
    answer = {
        "status": "answered",
        "reason": None,
        "answer": "北京交通费按票报销。",
        "citations": [
            {
                "sourceId": "transport",
                "version": 2,
                "chunkId": "chunk-3",
                "start": 10,
                "end": 20,
                "quote": "北京交通费按票报销。",
                "title": "交通办法",
            }
        ],
    }
    expected = {
        "tool": "save_note",
        "arguments": {"title": "北京交通核对", "content": answer["answer"]},
    }
    before = repr(answer)
    assert_equal(
        "用新标题和原回答正文生成计划",
        expected=expected,
        actual=planning.build_plan(answer, "北京交通核对"),
    )
    assert_equal("构建计划不能修改输入回答", expected=before, actual=repr(answer))


def test_schema(planning: ModuleType) -> None:
    """提交时拒绝未知工具以及缺失、多余或非法的参数"""
    book = planning.ApprovalBook()
    valid = {"title": "补充说明", "content": "正文"}
    invalid_calls: list[object] = [
        [],
        {"tool": "send_note", "arguments": valid},
        {"tool": "save_note", "arguments": valid, "approved": True},
        {"tool": "save_note", "arguments": "正文"},
    ]
    for fields in [
        {"title": "缺正文"},
        {**valid, "owner": "其他用户"},
        {**valid, "title": 7},
        {**valid, "title": ""},
        {**valid, "title": "🧳" * 101},
        {**valid, "content": False},
        {**valid, "content": ""},
        {**valid, "content": "文" * 2001},
    ]:
        invalid_calls.append({"tool": "save_note", "arguments": fields})

    for call in invalid_calls:
        assert_raises(ValueError, partial(book.submit, call), note="提交不符合约定的计划")

    edge = book.submit(
        {"tool": "save_note", "arguments": {"title": "🧳" * 100, "content": "文" * 2000}}
    )
    assert_equal("正好达到字符数上限时允许提交", expected="waiting_approval", actual=edge.status)


def draft(title: str = "修订后的标题") -> dict[str, object]:
    return {"tool": "save_note", "arguments": {"title": title, "content": "原回答"}}


def test_pending_snapshot(planning: ModuleType) -> None:
    """提交只建立待审批记录并冻结本次参数"""
    book = planning.ApprovalBook()
    fields = {"title": "审批前的标题", "content": "审批前的正文"}
    pending = book.submit({"tool": "save_note", "arguments": fields})
    fields["title"] = "送审后改的标题"
    fields["content"] = "送审后改的正文"
    assert_equal(
        "待审批记录应保留送审时的输入而且没有写入",
        expected=("waiting_approval", "审批前的标题", "审批前的正文", ()),
        actual=(
            pending.status,
            pending.arguments.title,
            pending.arguments.content,
            book.saved_notes(),
        ),
    )


def test_approval_binding(planning: ModuleType) -> None:
    """审批只接受对应调用和审批时看到的同一份参数"""
    book = planning.ApprovalBook()
    old = book.submit(draft("旧标题"))
    new = book.submit(draft("新标题"))
    assert_equal("两次提交的调用编号必须不同", expected=False, actual=old.call_id == new.call_id)
    assert_raises(
        KeyError,
        lambda: book.decide("call_inexistent", "approve", old.arguments),
        note="找不到调用编号时不能批准其他调用",
    )
    for shown in (old.arguments, replace(new.arguments, content="编辑后的正文")):
        assert_raises(
            ValueError,
            partial(book.decide, new.call_id, "approve", shown),
            note="审批所见参数和本次调用有差异",
        )
    assert_equal("不匹配的审批都不能写入", expected=(), actual=book.saved_notes())
    accepted = book.decide(new.call_id, "approve", new.arguments)
    assert_equal("合法审批仍能写入新调用", expected="saved", actual=accepted.status)


def test_approved_once(planning: ModuleType) -> None:
    """批准用送审参数写入笔记，同一批准重放只写一次"""
    book = planning.ApprovalBook()
    pending = book.submit(draft())
    comparing = Event()
    resume_first = Event()
    second_started = Event()
    first: Future[object] = Future()
    second: Future[object] = Future()

    class DelayedTitle(str):
        def __eq__(self, other: object) -> bool:
            # 标题值一样。第一次审批在比较参数时暂停，让第二次有机会读同一状态。
            comparing.set()
            resume_first.wait(timeout=4)
            return isinstance(other, str) and str(self) == str(other)

        def __ne__(self, other: object) -> bool:
            return not self == other

        def __hash__(self) -> int:
            return hash(str(self))

    def approve(shown: object, result: Future[object]) -> None:
        if result is second:
            second_started.set()
        try:
            result.set_result(book.decide(pending.call_id, "approve", shown))
        except BaseException as error:
            result.set_exception(error)
        finally:
            # 允许在读取状态前校验、或用其他方式比较参数的实现直接结束。
            comparing.set()

    shown = replace(pending.arguments, title=DelayedTitle(pending.arguments.title))
    Thread(target=approve, args=(shown, first), daemon=True).start()
    try:
        assert_equal("首次批准已开始处理", expected=True, actual=comparing.wait(timeout=2))
        Thread(target=approve, args=(pending.arguments, second), daemon=True).start()
        assert_equal("第二次批准已到达", expected=True, actual=second_started.wait(timeout=2))
        # 无锁时允许第二次先执行完。有锁时它可等首次审批提交后再继续。
        wait((second,), timeout=1)
    finally:
        resume_first.set()

    first_result = first.result(timeout=3)
    second_result = second.result(timeout=3)
    replay = book.decide(pending.call_id, "approve", pending.arguments)
    assert_equal(
        "两次重叠批准与之后的重试应共用同一个结果，并且只写入一次",
        expected=("saved", replay, replay, (pending.arguments,)),
        actual=(replay.status, first_result, second_result, book.saved_notes()),
    )
    assert_raises(
        ValueError,
        lambda: book.decide(pending.call_id, "reject", pending.arguments),
        note="首次批准以后不能改成拒绝",
    )


def test_reject(planning: ModuleType) -> None:
    """拒绝后不写入笔记，迟到的批准不能翻转决定"""
    book = planning.ApprovalBook()
    pending = book.submit(draft())
    rejected = book.decide(pending.call_id, "reject", pending.arguments)
    replay = book.decide(pending.call_id, "reject", pending.arguments)
    assert_equal("拒绝也能重放", expected=("rejected", rejected), actual=(rejected.status, replay))
    assert_raises(
        ValueError,
        lambda: book.decide(pending.call_id, "approve", pending.arguments),
        note="拒绝是调用的终态",
    )
    assert_equal("拒绝和迟到的批准都不写入", expected=(), actual=book.saved_notes())


def test_cancel(planning: ModuleType) -> None:
    """取消只结束等待中的调用，之后批准不能写入"""
    book = planning.ApprovalBook()
    pending = book.submit(draft())
    cancelled = book.cancel(pending.call_id)
    replay = book.cancel(pending.call_id)
    assert_equal(
        "取消可重复提交", expected=("cancelled", cancelled), actual=(cancelled.status, replay)
    )
    assert_raises(
        ValueError,
        lambda: book.decide(pending.call_id, "approve", pending.arguments),
        note="取消后收到批准应当报错",
    )
    assert_equal("取消后没有笔记", expected=(), actual=book.saved_notes())

    pending = book.submit(draft())
    saved = book.decide(pending.call_id, "approve", pending.arguments)
    assert_equal("取消不能改写已有终态", expected=saved, actual=book.cancel(pending.call_id))
    assert_equal("终态后的取消保留笔记", expected=(pending.arguments,), actual=book.saved_notes())
