"""一次工单分类的去向：看结束原因、本地校验、限次修复。依赖 diagram-kit 的 drawio_kit 和 Draw.io。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)
base = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "一条工单的去向",
    "先看回复有没有正常结束，再校验内容。只有内容不合规才值得再问一次",
    scheme="macaron",
)

diagram.group(40, 120, 650, 480, fill=diagram.t.soft, stroke="none")
send = diagram.box(80, 145, 240, 70, "请求模型", "消息历史与输出 Schema", role="lav")
finished = diagram.box(
    85, 255, 230, 90, "正常结束？", "没有拒绝或截断", role="apricot", shape="diamond"
)
validate = diagram.box(
    85, 390, 230, 90, "本地校验通过？", "语法、字段、证据", role="apricot", shape="diamond"
)
success = diagram.box(85, 525, 230, 55, "进入对应的队列", role="ok", shape="pill")
manual = diagram.box(404, 265, 230, 70, "转人工", "记下失败的原因", role="bad")
retry = diagram.box(404, 390, 230, 90, "还剩一次机会？", role="apricot", shape="diamond")
feedback = diagram.box(404, 517, 230, 70, "追加两条消息", "坏回复与校验原因", role="key")

diagram.edge(send, finished, src="B", dst="T")
diagram.edge(finished, validate, "是", src="B", dst="T")
diagram.edge(finished, manual, "否", src="R", dst="L")
diagram.edge(validate, success, "通过", src="B", dst="T")
diagram.edge(validate, retry, "不通过", src="R", dst="L")
diagram.edge(retry, manual, "没有", src="T", dst="B")
diagram.edge(retry, feedback, "有", src="B", dst="T")
diagram.edge(
    feedback,
    send,
    src="R",
    dst="R",
    points=[(666, 552), (666, 180)],
    key=True,
)
diagram.footer(45, 620, "最多请求两次，第一次也算一次机会。", w=630)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
