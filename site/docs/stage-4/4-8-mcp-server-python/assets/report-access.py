"""配图：报销单编号和用户身份分别从哪里进入查询。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=28, subtitle_size=18, node_size=24, sub_size=18, edge_label_size=16)
file = Path(__file__).resolve().with_suffix("")
d = Diagram("谁决定这次能看哪张单", "编号由模型给，用户由连接方式决定", scheme="macaron")

request = d.box(50, 120, 270, 110, "工具参数", "report_id：BX-07\n模型填写，不可信", role="peach")
identity = d.box(
    380, 120, 270, 110, "当前用户", "stdio：启动参数 --owner\nHTTP：令牌里的 sub", role="lav"
)
handler = d.box(175, 300, 350, 90, "get_report", "把两个值一起交给查询", role="lav")
storage = d.box(175, 460, 350, 90, "SQLite 只读连接", "owner = ? AND report_id = ?", role="mint")
d.edge(request, handler, src="B", dst=(0.25, 0))
d.edge(identity, handler, src="B", dst=(0.75, 0))
d.edge(handler, storage, "绑定参数", src="B", dst="T")
d.text(50, 575, 600, 44, "工具参数里没有用户，模型没办法替别人查。", size=18)

d.save(str(file.with_suffix(".drawio")))
d.export(str(file.with_suffix(".drawio")), str(file.with_suffix(".png")), scale=d.scale_for(4000))
