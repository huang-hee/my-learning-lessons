"""用 drawio_kit 绘制从接收提交到切换产物的流程。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=18, edge_label_size=16, title_size=28, subtitle_size=18)
diagram = Diagram("从推送到发布", "提交记录和当前产物分开推进", scheme="macaron")
received = diagram.box(70, 120, 300, 70, "接收 main 提交", "钩子取得提交 ID", shape="pill")
check = diagram.box(65, 240, 310, 130, "制度检查通过？", "校验数据与人工确认", role="peach", shape="diamond")
build = diagram.box(70, 430, 300, 70, "构建并归档产物", "releases / 提交 ID", role="lav")
active = diagram.box(70, 570, 300, 70, "切换 current", "读者开始读取目标产物", role="ok")
blocked = diagram.box(455, 270, 260, 70, "记录失败", "current 保持原值", role="bad")
restore = diagram.box(455, 570, 260, 70, "指定回滚目标", "确认历史产物可用", role="lav")

diagram.edge(received, check, src="B", dst="T")
diagram.edge(check, build, "是", src="B", dst="T")
diagram.edge(check, blocked, "否", src="R", dst="L")
diagram.edge(build, active, src="B", dst="T")
diagram.edge(restore, active, src="L", dst="R")
diagram.text(455, 412, 260, 94, "构建失败也会停止，\n旧版本继续可读。", size=18)
diagram.text(70, 680, 650, 32, "发布和回滚都会切换入口，构建只发生在发布路径。", size=17)

output = Path(__file__).with_suffix("")
source = str(output.with_suffix(".drawio"))
diagram.save(source)
diagram.export(source, str(output.with_suffix(".png")), scale=diagram.scale_for(4000))
