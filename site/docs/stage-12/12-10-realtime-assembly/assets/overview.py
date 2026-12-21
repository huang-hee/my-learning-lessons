"""两层断线续传。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=18, node_size=23, sub_size=19, edge_label_size=17)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "两层断线续传",
    "每一层都从自己已收到的连续序号继续。",
    scheme="macaron",
)

diagram.group(40, 115, 490, 310, "上游 · Gateway 接 Agent Core 的 SSE", label_size=19)
diagram.group(40, 455, 490, 545, "下游 · 浏览器经 BFF 桥接 WebSocket", label_size=19)

gap = diagram.box(65, 165, 440, 70, "Gateway 发现缺口", "缓存到 seq=2，先看到 seq=4")
upstream = diagram.box(65, 295, 440, 80, "从 Agent Core 补回 3、4", "SSE 重连带 Last-Event-ID: 2", role="key")

ticket = diagram.box(65, 505, 440, 75, "浏览器 WS 断开后换新票", "带 last_seq=2 重订阅")
replay = diagram.box(65, 625, 440, 75, "等待 WS 回放", "从 seq=3 开始检查事件是否连续", role="apricot")
live = diagram.box(60, 815, 193, 115, "WS 回放", "补回 seq=3、4\n继续收实时帧", role="ok")
history = diagram.box(315, 815, 195, 115, "HTTP 补洞", "after=2 查 JSON\n与实时帧按 seq 合并", role="mint")

diagram.edge(gap, upstream, src="B", dst="T")
diagram.edge(ticket, replay, src="B", dst="T")
diagram.edge(replay, live, "可回放", src="BL", dst="T", points=[(175, 755), (156.5, 755)])
diagram.edge(replay, history, "需重同步", src="BR", dst="T", points=[(395, 755), (412.5, 755)])

diagram.text(60, 385, 450, 30, "SSE 重连时，浏览器连接可保持。", size=18, color=diagram.t.muted)
diagram.text(60, 950, 450, 30, "两路补回同一个 seq 时，只应用一次。", size=18, color=diagram.t.muted)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
