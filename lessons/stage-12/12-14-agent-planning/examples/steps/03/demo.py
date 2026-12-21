from dataclasses import replace

from planning import Answer, ApprovalBook, build_plan

SOURCE = "🧳 差旅管理办法\n\n第 4.2 条 上海住宿每晚上限 650 元。超出部分须补充说明。"
SUPPORTED: Answer = {
    "status": "answered",
    "answer": "上海住宿每晚上限 650 元。",
    "reason": None,
    "citations": [
        {
            "sourceId": "travel-policy",
            "version": 1,
            "chunkId": "chunk-2",
            "start": 10,
            "end": 43,
            "quote": SOURCE[10:43],
            "title": "差旅管理办法",
        }
    ],
}
UNSUPPORTED: Answer = {
    "status": "refused",
    "answer": None,
    "reason": "no_evidence",
    "citations": [],
}


def main() -> None:
    # region 编辑再计划
    print("第 1 幕　查询制度后编辑笔记标题")
    print(f"回答：{SUPPORTED['answer']}")
    cite = SUPPORTED["citations"][0]
    print(f"引用：{cite['title']} v{cite['version']}，原文 [{cite['start']}, {cite['end']})")
    title = "上海住宿上限核对"
    plan = build_plan(SUPPORTED, title)
    print(f"编辑后的计划：{plan}")
    print(f"深圳租车问题：{UNSUPPORTED['reason']}，计划：{build_plan(UNSUPPORTED, title)}")
    if plan is None:
        return
    # endregion 编辑再计划

    print("\n第 2 幕　提交只产生待审批记录")
    book = ApprovalBook()
    pending = book.submit(plan)
    print(f"状态：{pending.status}，写入数：{len(book.saved_notes())}")
    try:
        book.submit({"tool": "save_note", "arguments": {"title": title}})
    except ValueError:
        print("缺少正文的计划无法提交")

    print("\n第 3 幕　核对同一份参数，批准重复送达")
    changed = replace(pending.arguments, title="改成其他标题")
    try:
        book.decide(pending.call_id, "approve", changed)
    except ValueError:
        print(f"改过标题的请求不能批准旧计划，写入数：{len(book.saved_notes())}")
    saved = book.decide(pending.call_id, "approve", pending.arguments)
    replay = book.decide(pending.call_id, "approve", pending.arguments)
    print(f"首次：{saved.status}，重放：{replay.status}，写入数：{len(book.saved_notes())}")
    print(f"已保存：{book.saved_notes()[0].title}")

    print("\n第 4 幕　拒绝和取消各自留下终态")
    other = ApprovalBook()
    pending = other.submit(plan)
    rejected = other.decide(pending.call_id, "reject", pending.arguments)
    print(f"拒绝：{rejected.status}，写入数：{len(other.saved_notes())}")
    pending = other.submit(plan)
    cancelled = other.cancel(pending.call_id)
    print(f"取消：{cancelled.status}，写入数：{len(other.saved_notes())}")
    try:
        other.decide(pending.call_id, "approve", pending.arguments)
    except ValueError:
        print("取消后的批准未执行")


if __name__ == "__main__":
    try:
        main()
    except NotImplementedError:
        print("继续完成当前步骤后再运行。")
