"""审批事件的 outbox 投递。运行前把 DIAGRAM_KIT_SCRIPTS 设为 diagram-kit 的 scripts 目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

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
    40, 440, 220, 176, "本地接收端", "先验签，再开事务 B\n记录 eventId 并写\n本地工单审批结果", role="mint",
)
retry = diagram.box(
    282, 440, 198, 176, "稍后重试", "超时、408\n429、5xx\n先等 5～10 秒\n再等 10～20 秒", role="note",
)
sent = diagram.box(40, 680, 220, 76, "记为 sent", role="ok", shape="pill")
dead = diagram.box(282, 680, 198, 76, "进死信", "不再自动发", role="bad")

diagram.edge(write, send, src="B", dst="T")
diagram.edge(send, receive, src="BL", dst="T")
# 出口对准「稍后重试」的正中，画成一条直线
diagram.edge(send, retry, "值得再试", src=((381 - 40) / 440, 1), dst="T")
diagram.edge(receive, sent, "返回 2xx", src="B", dst="T")
diagram.edge(retry, dead, "第 3 次失败", src="B", dst="T")
# 3xx 和其余 4xx 不经过重试，从右侧绕到死信
diagram.edge(send, dead, src="R", dst="R", points=[(512, 320), (512, 718)])
diagram.text(522, 480, 96, 96, "3xx、\n其余 4xx", size=22)

diagram.box(
    40, 800, 440, 100, "应答丢了也能重投", "同一个 eventId 只应用一次", role="soft",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
