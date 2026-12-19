"""绘制主窗口调用系统对话框时的权限路径。"""
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=27, node_size=22, sub_size=17, edge_label_size=16)
diagram = Diagram(
    "主窗口可以调用哪一种对话框？",
    "同一个 dialog 插件，显示消息和选择文件是两条独立命令",
    scheme="macaron",
)

diagram.band(40, 112, 610, 105, "页面", label_w=90)
diagram.band(40, 235, 610, 125, "Tauri", label_w=90)
diagram.band(40, 378, 610, 130, "结果", label_w=90)
page = diagram.box(242, 126, 278, 71, "main · 本地 WebView", "页面通过 invoke 发请求", role="lav")
gate = diagram.box(242, 255, 278, 82, "main 权限能力配置", "只授予 dialog:allow-message", role="lav")
native = diagram.box(146, 405, 207, 71, "系统消息框", "调用允许", role="mint")
denied = diagram.box(431, 405, 193, 71, "调用拒绝", "文件选择框不打开", role="peach")

diagram.edge(page, gate, src=(0.5, 1), dst=(0.5, 0))
diagram.edge(gate, native, "显示消息", src=(0.2, 1), dst=(0.5, 0))
diagram.edge(gate, denied, "选择文件", src=(0.8, 1), dst=(0.5, 0))
diagram.legend(44, 536, [("mint", "已授权"), ("peach", "权限缺失")])
diagram.text(
    44, 566, 598, 26, "读图：权限按窗口与命令一起匹配。", size=17, color=diagram.t.muted,
)

base = Path(__file__).with_suffix("")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")), str(base.with_suffix(".png")), scale=diagram.scale_for(4000),
)
