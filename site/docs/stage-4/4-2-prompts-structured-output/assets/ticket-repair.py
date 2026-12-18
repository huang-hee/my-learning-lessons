"""工单分类的本地校验和限次修复。依赖 diagram-kit 的 drawio_kit 和 Draw.io。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)
base = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "工单分类怎样限次修复",
    "服务端返回回复后，本地判断能否交给下游",
    scheme="macaron",
)

diagram.group(40, 120, 650, 350, fill=diagram.t.soft, stroke="none")
send = diagram.box(90, 145, 230, 70, "请求模型", "消息历史与输出 Schema", role="lav")
validate = diagram.box(
    100,
    260,
    210,
    90,
    "本地校验通过？",
    "语法、字段、证据",
    role="apricot",
    shape="diamond",
)
success = diagram.box(90, 400, 230, 55, "返回 TicketRoute", role="ok", shape="pill")
retry = diagram.box(
    414, 260, 210, 90, "还剩一次机会？", role="apricot", shape="diamond"
)
stop = diagram.box(404, 145, 230, 70, "报告失败", "保留最后一次校验原因", role="bad")
feedback = diagram.box(
    404, 390, 230, 70, "追加两条消息", "坏回复与本地错误说明", role="key"
)

diagram.edge(send, validate, src="B", dst="T")
diagram.edge(validate, success, "通过", src="B", dst="T")
diagram.edge(validate, retry, "失败", src="R", dst="L")
diagram.edge(retry, stop, "没有", src="T", dst="B")
diagram.edge(retry, feedback, "有", src="B", dst="T")
diagram.edge(
    feedback,
    send,
    src="R",
    dst="T",
    points=[(666, 425), (666, 108), (205, 108)],
    key=True,
)
diagram.footer(45, 490, "最多发送两次请求。第一次请求也占用一次机会。", w=630)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
