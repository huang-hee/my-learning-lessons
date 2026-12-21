"""审批事件的 outbox 投递。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=32, subtitle_size=22, node_size=27, sub_size=23, edge_label_size=22)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "审批事件怎么送达？",
    "WO-1001 ↔ INC-123 · APPROVED",
    scheme="macaron",
)

write = diagram.box(
    40, 120, 440, 104, "企业端事务 A", "同时写审批结果和 outbox\n两条记录一起提交",
)
send = diagram.box(
    40, 270, 440, 100, "独立投递器", "读取到期的 outbox 事件\n发送带 HMAC 签名的 Webhook", role="apricot",
)
receive = diagram.box(
    40, 430, 220, 144, "本地接收端", "先验签，再开事务 B\n记录 eventId 并写\n本地工单审批结果", role="mint",
)
retry = diagram.box(
    282, 430, 198, 144, "失败重试", "第 1 次等 5 秒\n第 2 次等 10 秒\n第 3 次入死信", role="bad",
)
sent = diagram.box(40, 634, 220, 68, "记为 sent", role="ok", shape="pill")

diagram.edge(write, send, src="B", dst="T")
diagram.edge(send, receive, src="BL", dst="T")
diagram.edge(send, retry, "非 2xx 或超时", src="BR", dst="T")
diagram.edge(receive, sent, "返回 2xx", src="B", dst="T")

diagram.box(
    40, 750, 440, 100, "应答丢了也能重投", "同一个 eventId 只应用一次", role="soft",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
